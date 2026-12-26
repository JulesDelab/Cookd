import { useEffect, useRef, useState } from "react";
import { emptyKitchen, unitLabel } from "../domain/model";
import { errorMessage } from "../messages";
import type { Update } from "../storage/changes";
import { IngredientEditor } from "../ui/IngredientPicker";
import { Pantry, PantryHeading } from "../ui/Pantry";
import { Loader, Modal } from "../ui/common";
import type { apiClient } from "./client";
import type { StoredPantryItem } from "./planning";
import { editorIngredient, type Ingredient, type Preferences } from "./schema";

export function PantrySection({
  request,
  preferences,
  manage,
  acceptIngredients,
  saveIngredient,
}: {
  request: ReturnType<typeof apiClient>;
  preferences: Preferences;
  manage: () => void;
  acceptIngredients: (ingredients: Ingredient[]) => void;
  saveIngredient: (
    next: ReturnType<typeof editorIngredient>,
    expected: Ingredient,
  ) => Promise<Ingredient>;
}) {
  const [data, setData] = useState<{
    stock: StoredPantryItem[];
    ingredients: Ingredient[];
  }>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const loadVersion = useRef(0);

  async function load() {
    const version = ++loadVersion.current;
    setLoading(true);
    setError("");
    try {
      const [stock, ingredients] = await Promise.all([
        request<StoredPantryItem[]>("pantry"),
        request<Ingredient[]>("ingredients"),
      ]);
      if (loadVersion.current === version) {
        setData({ stock, ingredients });
        acceptIngredients(ingredients);
      }
    } catch (error) {
      if (loadVersion.current === version) setError(errorMessage(error));
    } finally {
      if (loadVersion.current === version) setLoading(false);
    }
  }
  useEffect(() => {
    void load();
    return () => {
      loadVersion.current++;
    };
  }, [request]);

  if (!data)
    return (
      <>
        <PantryHeading
          manage={manage}
          refresh={() => void load()}
          busy={loading}
        />
        {loading ? (
          <Loader label="Chargement des provisions" />
        ) : (
          <div className="notice warning" role="alert">
            {error}
            <button className="secondary" onClick={() => void load()}>
              Réessayer
            </button>
          </div>
        )}
      </>
    );

  const kitchen = {
    ...emptyKitchen(),
    preferences,
    pantry: data.stock,
    ingredients: data.ingredients.map(editorIngredient),
  };
  const update: Update = async (change) => {
    const changes = change(kitchen);
    const ingredient = changes.ingredients?.put?.[0];
    const expected = data.ingredients.find(
      (item) => item.id === ingredient?.id,
    );
    if (ingredient && expected) {
      const saved = await saveIngredient(ingredient, expected);
      setData(
        (current) =>
          current && {
            ...current,
            ingredients: current.ingredients.map((item) =>
              item.id === saved.id ? saved : item,
            ),
          },
      );
    }
    const item = changes.pantry?.put?.[0];
    if (item) {
      const { ingredientId, ...stock } = item;
      const version =
        data.stock.find((entry) => entry.ingredientId === ingredientId)
          ?.version ?? null;
      const saved = await request<StoredPantryItem>(
        `pantry/${ingredientId}`,
        "PUT",
        { version, stock },
      );
      setData(
        (current) =>
          current && {
            ...current,
            stock: [
              ...current.stock.filter(
                (entry) => entry.ingredientId !== ingredientId,
              ),
              saved,
            ],
          },
      );
    }
    const removed = changes.pantry?.remove?.[0];
    const existing = data.stock.find((entry) => entry.ingredientId === removed);
    if (existing) {
      await request(`pantry/${removed}`, "DELETE", {
        version: existing.version,
      });
      setData(
        (current) =>
          current && {
            ...current,
            stock: current.stock.filter(
              (entry) => entry.ingredientId !== removed,
            ),
          },
      );
    }
  };

  return (
    <Pantry
      kitchen={kitchen}
      update={update}
      onManage={manage}
      onRefresh={() => void load()}
      refreshing={loading}
      refreshError={error}
    />
  );
}

export function IngredientManagement({
  ingredients,
  busy,
  back,
  refresh,
  saveIngredient,
}: {
  ingredients: Ingredient[];
  busy: boolean;
  back: () => void;
  refresh: () => Promise<void>;
  saveIngredient: (
    next: ReturnType<typeof editorIngredient>,
    expected?: Ingredient,
  ) => Promise<Ingredient>;
}) {
  const [selected, setSelected] = useState<Ingredient | null>();
  return (
    <>
      <button className="text-button back" onClick={back} disabled={busy}>
        ← Retour au garde-manger
      </button>
      <div className="page-heading">
        <h1>Gérer les ingrédients</h1>
        <div className="actions">
          <button
            className="primary"
            disabled={busy}
            onClick={() => setSelected(null)}
          >
            Ajouter un ingrédient
          </button>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => void refresh()}
          >
            Actualiser les ingrédients
          </button>
        </div>
      </div>
      <section className="paper form-stack">
        {ingredients.length ? (
          ingredients.map((ingredient) => (
            <button
              className="match"
              key={ingredient.id}
              disabled={busy}
              onClick={() => setSelected(ingredient)}
            >
              <strong>{ingredient.name}</strong>
              <small>
                Unité par défaut · {unitLabel(ingredient.defaultUnit)}
              </small>
            </button>
          ))
        ) : (
          <p>
            Aucun ingrédient enregistré. Ajoutez-en un pour l’utiliser dans vos
            recettes.
          </p>
        )}
      </section>
      {selected !== undefined && (
        <Modal
          title={selected ? "Modifier l’ingrédient" : "Ajouter un ingrédient"}
          onClose={() => setSelected(undefined)}
        >
          <IngredientEditor
            initial={selected ? editorIngredient(selected) : undefined}
            onCancel={() => setSelected(undefined)}
            onSave={async (value) => {
              await saveIngredient(value, selected ?? undefined);
              setSelected(undefined);
            }}
          />
        </Modal>
      )}
    </>
  );
}
