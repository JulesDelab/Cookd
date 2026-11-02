import type { Update } from "../storage/changes";
import { useState } from "react";
import {
  type Kitchen,
  type Recipe,
  type ScalingForm,
  label,
  parseNumber,
} from "../domain/model";
import {
  newSession,
  scalingToForm,
  updateSessionInput,
  resolveSession,
} from "../domain/sessions";
import { calculationMessage, errorMessage } from "../messages";
import { ErrorText, UnitSelect } from "./common";
import { QuantityDetails } from "./QuantityDetails";
import { decimalText as num, quantityText } from "../domain/display";
export function SessionControls({
  recipe,
  kitchen,
  update,
  showIngredients = false,
  onPreviewChange,
}: {
  recipe: Recipe;
  kitchen: Kitchen;
  update: Update;
  showIngredients?: boolean;
  onPreviewChange?: (form: ScalingForm) => void;
}) {
  const saved =
    kitchen.selection.find((s) => s.recipeId === recipe.id) ||
    newSession(recipe);
  const rounding = kitchen.preferences.rounding;
  const [form, setForm] = useState<ScalingForm>(
      () => saved.inputDraft || scalingToForm(saved.scaling),
    ),
    [saveError, setSaveError] = useState("");
  const session = updateSessionInput(
      recipe,
      saved,
      form,
      kitchen.preferences.measures,
      kitchen.ingredients,
    ),
    result = resolveSession(
      recipe,
      session,
      kitchen.preferences.measures,
      kitchen.ingredients,
    );
  const originalIds = [
    ...new Set(
      recipe.ingredients
        .map((l) => l.ingredientId)
        .filter((v): v is string => !!v),
    ),
  ];
  function change(next: ScalingForm) {
    setForm(next);
    onPreviewChange?.(next);
    setSaveError("");
    void update((k) => {
      const current =
        k.selection.find((s) => s.recipeId === recipe.id) || newSession(recipe);
      const currentRecipe = k.recipes.find((r) => r.id === recipe.id)!;
      return {
        selection: {
          put: [
            updateSessionInput(
              currentRecipe,
              current,
              next,
              k.preferences.measures,
              k.ingredients,
            ),
          ],
          order: k.selection
            .filter((s) => s.recipeId !== recipe.id)
            .map((s) => s.recipeId)
            .concat(recipe.id),
        },
        checked: [],
      };
    }).catch((e) => setSaveError(errorMessage(e)));
  }
  function patch(changes: Partial<ScalingForm>) {
    change({ ...form, ...changes });
  }
  return (
    <div className="session-controls form-stack">
      <h3>Adapter les quantités</h3>
      <p className="small muted">
        Recette de référence : {num(recipe.portions!)} portions. Ces choix
        changent seulement votre session; les temps et les températures restent
        les mêmes.
      </p>
      <label>
        Méthode pour {recipe.title}
        <select
          value={form.method}
          onChange={(e) =>
            patch({
              method: e.target.value as ScalingForm["method"],
              portions: form.portions || String(recipe.portions),
            })
          }
        >
          <option value="portions">Par portions</option>
          <option value="ingredient">Par ingrédient</option>
        </select>
      </label>
      {form.method === "portions" ? (
        <label>
          Portions souhaitées
          <input
            type="text"
            inputMode="decimal"
            maxLength={250}
            value={form.portions}
            aria-label={`Portions souhaitées pour ${recipe.title}`}
            aria-invalid={"error" in result}
            aria-describedby={`session-error-${recipe.id}`}
            onChange={(e) => patch({ portions: e.target.value })}
          />
        </label>
      ) : (
        <>
          <label>
            Ingrédient à utiliser
            <select
              aria-label={`Ingrédient à utiliser pour ${recipe.title}`}
              value={form.ingredientId}
              onChange={(e) => {
                const ingredientId = e.target.value,
                  line = recipe.ingredients.find(
                    (l) => l.ingredientId === ingredientId,
                  );
                patch({
                  ingredientId,
                  amount: line?.amount == null ? "" : String(line.amount),
                  unit: line?.unit || "g",
                });
              }}
            >
              <option value="">Choisir un ingrédient mesuré</option>
              {originalIds.map((ingredientId) => {
                const lines = recipe.ingredients.filter(
                    (l) => l.ingredientId === ingredientId,
                  ),
                  i = kitchen.ingredients.find((i) => i.id === ingredientId)!;
                const invalid = lines.length !== 1 || lines[0].kind === "taste";
                return (
                  <option
                    key={ingredientId}
                    value={ingredientId}
                    disabled={invalid}
                  >
                    {label(i)}
                    {lines.length > 1
                      ? " — quantités à regrouper"
                      : lines[0].kind === "taste"
                        ? " — au goût"
                        : ""}
                  </option>
                );
              })}
            </select>
          </label>
          <div className="two-fields">
            <label>
              Quantité à utiliser
              <input
                type="text"
                inputMode="decimal"
                maxLength={250}
                aria-label={`Quantité à utiliser pour ${recipe.title}`}
                value={form.amount}
                aria-invalid={"error" in result}
                aria-describedby={`session-error-${recipe.id}`}
                onChange={(e) => patch({ amount: e.target.value })}
              />
            </label>
            <UnitSelect
              label="Unité de la quantité à utiliser"
              value={form.unit}
              onChange={(unit) =>
                patch({
                  unit,
                })
              }
            />
          </div>
          <QuantityDetails
            update={update}
            kitchen={kitchen}
            ingredientId={form.ingredientId}
            quantity={{
              amount: parseNumber(form.amount),
              unit: form.unit,
            }}
          />
        </>
      )}
      <div id={`session-error-${recipe.id}`}>
        {"error" in result ? (
          <ErrorText>{calculationMessage(result.error)}</ErrorText>
        ) : (
          <p className="session-result">
            {form.method === "ingredient"
              ? `Selon ${kitchen.ingredients.find((i) => i.id === form.ingredientId)?.name} : ${quantityText({ amount: parseNumber(form.amount), unit: form.unit }, rounding)} · environ `
              : "Pour "}
            {num(result.portions)} portions · ×{num(result.factor)}
          </p>
        )}
      </div>
      <label className="check-label">
        <input
          type="checkbox"
          checked={saved.includedInShopping}
          onChange={(e) => {
            const includedInShopping = e.target.checked;
            void update((k) => {
              const current =
                k.selection.find((s) => s.recipeId === recipe.id) ||
                newSession(recipe);
              const currentRecipe = k.recipes.find((r) => r.id === recipe.id)!;
              return {
                selection: {
                  put: [
                    {
                      ...updateSessionInput(
                        currentRecipe,
                        current,
                        form,
                        k.preferences.measures,
                        k.ingredients,
                      ),
                      includedInShopping,
                    },
                  ],
                  order: k.selection
                    .filter((s) => s.recipeId !== recipe.id)
                    .map((s) => s.recipeId)
                    .concat(recipe.id),
                },
                checked: [],
              };
            }).catch((e) => setSaveError(errorMessage(e)));
          }}
        />
        Ajouter à la liste d’épicerie
      </label>
      <button
        type="button"
        className="text-button"
        onClick={() => change(scalingToForm(newSession(recipe).scaling))}
      >
        Revenir aux quantités de référence
      </button>
      <ErrorText>{saveError}</ErrorText>
      {showIngredients && !("error" in result) && (
        <div>
          <h3>Quantités pour cette session</h3>
          <ul className="ingredient-list">
            {recipe.ingredients.map((l) => {
              const quantity = {
                ...l,
                amount: l.amount === null ? null : l.amount * result.factor,
              };
              return (
                <li className="session-ingredient" key={l.id}>
                  <div className="session-ingredient-heading">
                    <span>
                      {kitchen.ingredients.find((i) => i.id === l.ingredientId)
                        ?.name || "Ingrédient non choisi"}
                    </span>
                    <strong>
                      {l.kind === "taste"
                        ? "Au goût"
                        : quantityText(quantity, rounding)}
                    </strong>
                  </div>
                  {l.kind === "amount" && (
                    <QuantityDetails
                      update={update}
                      kitchen={kitchen}
                      ingredientId={l.ingredientId}
                      quantity={quantity}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
