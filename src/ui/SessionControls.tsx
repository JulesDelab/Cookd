import type { Update } from "../storage/changes";
import { useState } from "react";
import {
  type Kitchen,
  type CookingSession,
  type ScalingForm,
  label,
  parseNumber,
} from "../domain/model";
import {
  newSession,
  scalingToForm,
  updateSessionInput,
  resolveSession,
  type CookingRecipe,
} from "../domain/sessions";
import { calculationMessage, errorMessage } from "../messages";
import { ErrorText, UnitSelect } from "./common";
import { QuantityDetails } from "./QuantityDetails";
import { decimalText as num, quantityText } from "../domain/display";
export function SessionControls({
  recipe,
  kitchen,
  update,
  onSave,
  disabled = false,
  onPreviewChange,
  allowShopping = false,
}: {
  recipe: CookingRecipe;
  kitchen: Kitchen;
  update: Update;
  onSave: (session: CookingSession) => Promise<void>;
  disabled?: boolean;
  onPreviewChange?: (form: ScalingForm) => void;
  allowShopping?: boolean;
}) {
  const saved =
    kitchen.selection.find((s) => s.recipeId === recipe.id) ||
    newSession(recipe);
  const rounding = kitchen.preferences.rounding;
  const [form, setForm] = useState<ScalingForm>(
      () => saved.inputDraft || scalingToForm(saved.scaling),
    ),
    [saveError, setSaveError] = useState(""),
    [saving, setSaving] = useState(false);
  const [shopping, setShopping] = useState<boolean>();
  const includedInShopping = shopping ?? saved.includedInShopping;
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
  }
  function patch(changes: Partial<ScalingForm>) {
    change({ ...form, ...changes });
  }
  async function submit() {
    setSaving(true);
    setSaveError("");
    try {
      await onSave({ ...session, includedInShopping });
      setShopping(undefined);
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <fieldset
      className="session-controls form-stack"
      disabled={saving || disabled}
    >
      <legend className="sr-only">Adapter les quantités</legend>
      <p className="small muted">
        Recette de référence · {num(recipe.portions!)}{" "}
        {recipe.portions === 1 ? "portion" : "portions"}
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
                  i = kitchen.ingredients.find((i) => i.id === ingredientId);
                const invalid =
                  !i || lines.length !== 1 || lines[0].kind === "taste";
                return (
                  <option
                    key={ingredientId}
                    value={ingredientId}
                    disabled={invalid}
                  >
                    {i ? label(i) : "Ingrédient introuvable"}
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
            {num(result.portions)}{" "}
            {result.portions === 1 ? "portion" : "portions"} · ×
            {num(result.factor)}
          </p>
        )}
      </div>
      {allowShopping && (
        <label className="check-label">
          <input
            type="checkbox"
            checked={includedInShopping}
            onChange={(e) => setShopping(e.target.checked)}
          />
          Inclure dans la liste d’épicerie
        </label>
      )}
      <button
        type="button"
        className="text-button"
        onClick={() => change(scalingToForm(newSession(recipe).scaling))}
      >
        Revenir aux quantités de référence
      </button>
      <button type="button" className="primary" onClick={() => void submit()}>
        {saving
          ? "Enregistrement…"
          : session.inputDraft
            ? "Enregistrer la saisie incomplète"
            : "Enregistrer les quantités"}
      </button>
      <ErrorText>{saveError}</ErrorText>
    </fieldset>
  );
}

export function SessionSummary({
  recipe,
  kitchen,
  session,
  showScale = true,
}: {
  recipe: CookingRecipe;
  kitchen: Pick<Kitchen, "ingredients" | "preferences">;
  session: CookingSession;
  showScale?: boolean;
}) {
  const result = resolveSession(
    recipe,
    session,
    kitchen.preferences.measures,
    kitchen.ingredients,
    false,
  );
  if ("error" in result)
    return <p className="small">{calculationMessage(result.error)}</p>;
  const scaling = session.scaling;
  const anchor =
    scaling.method === "ingredient" &&
    kitchen.ingredients.find((item) => item.id === scaling.ingredientId);
  const parts: string[] = [];
  if (anchor && scaling.method === "ingredient")
    parts.push(
      anchor.name,
      quantityText(scaling.target, kitchen.preferences.rounding),
    );
  if (showScale) {
    const unit = result.portions === 1 ? "portion" : "portions";
    parts.push(`${num(result.portions)} ${unit}`, `×${num(result.factor)}`);
  }
  return parts.length ? (
    <p className="small muted">{parts.join(" · ")}</p>
  ) : null;
}
