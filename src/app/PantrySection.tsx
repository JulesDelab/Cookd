import { useEffect, useState } from "react";
import { errorMessage } from "../messages";
import { Pantry, PantryHeading } from "../ui/Pantry";
import { ErrorNotice, Loader } from "../ui/common";
import type { apiClient } from "./client";
import type { PantryQuantityResult, StoredPantryItem } from "./planning";
import { editorIngredient, type Ingredient, type Preferences } from "./schema";

export function PantrySection({
  request,
  manage,
  acceptIngredients,
  acceptIngredient,
  preferences,
}: {
  request: ReturnType<typeof apiClient>;
  manage: () => void;
  acceptIngredients: (ingredients: Ingredient[]) => void;
  acceptIngredient: (ingredient: Ingredient) => void;
  preferences: Preferences;
}) {
  const [stock, setStock] = useState<StoredPantryItem[]>();
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void Promise.all([
      request<StoredPantryItem[]>("pantry"),
      request<Ingredient[]>("ingredients"),
    ])
      .then(([stock, ingredients]) => {
        if (!current) return;
        setStock(stock);
        setIngredients(ingredients);
        acceptIngredients(ingredients);
      })
      .catch((error: unknown) => {
        if (current) setError(errorMessage(error));
      });
    return () => {
      current = false;
    };
  }, [request, attempt, acceptIngredients]);

  return (
    <section className="cookbook provisions-page pantry-page">
      <PantryHeading manage={manage} busy={!stock && !error} />
      {stock ? (
        <Pantry
          ingredients={ingredients.map(editorIngredient)}
          stock={stock.map(({ version: _version, ...item }) => item)}
          preferences={preferences}
          save={async ({ ingredientId, ...item }, ingredient) => {
            const version =
              stock.find((entry) => entry.ingredientId === ingredientId)
                ?.version ?? null;
            const path = `pantry/${ingredientId}`;
            let saved: StoredPantryItem;
            if (ingredient) {
              const expected = ingredients.find(
                ({ id }) => id === ingredientId,
              );
              const result = await request<PantryQuantityResult>(path, "PUT", {
                version,
                stock: item,
                ingredient: expected
                  ? {
                      version: expected.version,
                      conversionRates: ingredient.conversionRates,
                    }
                  : { create: ingredient },
              });
              const fresh = result.ingredient;
              setIngredients((list) => [
                ...list.filter(({ id }) => id !== fresh.id),
                fresh,
              ]);
              acceptIngredient(fresh);
              saved = result.stock;
            } else {
              saved = await request<StoredPantryItem>(path, "PUT", {
                version,
                stock: item,
              });
            }
            setStock((current) =>
              version === null
                ? [...(current ?? []), saved]
                : current?.map((entry) =>
                    entry.ingredientId === ingredientId ? saved : entry,
                  ),
            );
          }}
          remove={async (ingredientId) => {
            const existing = stock.find(
              (entry) => entry.ingredientId === ingredientId,
            );
            if (!existing) return;
            await request(`pantry/${ingredientId}`, "DELETE", {
              version: existing.version,
            });
            setStock((list) =>
              list?.filter((entry) => entry.ingredientId !== ingredientId),
            );
          }}
        />
      ) : error ? (
        <ErrorNotice
          message={error}
          onRetry={() => {
            setError("");
            setAttempt((value) => value + 1);
          }}
        />
      ) : (
        <Loader label="Chargement des provisions" />
      )}
    </section>
  );
}
