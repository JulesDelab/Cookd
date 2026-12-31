import { useEffect, useState } from "react";
import type { Update } from "../storage/changes";
import {
  type CookingSession,
  type Kitchen,
  type Recipe,
  type ScalingForm,
  type Unit,
  parseAmount,
  unitLabel,
} from "../domain/model";
import { decimalText, quantityText } from "../domain/display";
import { clean } from "../domain/units";
import {
  newSession,
  resolveSession,
  scalingToForm,
  updateSessionInput,
} from "../domain/sessions";
import { calculationMessage, errorMessage } from "../messages";
import { ErrorText, UnitSelect } from "./common";
import { QuantityDetails } from "./QuantityDetails";

const presets = [
  [0.5, "½×"],
  [1, "1×"],
  [2, "2×"],
  [3, "3×"],
] as const;
const editableAmount = (value: number) =>
  String(clean(value)).replace(".", ",");

export function RecipeScaling({
  recipe,
  kitchen,
  update,
  busy,
  onPreview,
  onCancel,
  onSave,
}: {
  recipe: Recipe;
  kitchen: Kitchen;
  update: Update;
  busy: boolean;
  onPreview: (form: ScalingForm) => void;
  onCancel: () => void;
  onSave: (session: CookingSession) => Promise<void>;
}) {
  const saved = kitchen.selection[0] ?? newSession(recipe);
  const [form, setForm] = useState(
    () => saved.inputDraft ?? scalingToForm(saved.scaling),
  );
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const { preferences, ingredients } = kitchen;
  const resolve = (session: CookingSession) =>
    resolveSession(recipe, session, preferences.measures, ingredients);
  const candidate = updateSessionInput(
    recipe,
    saved,
    form,
    preferences.measures,
    ingredients,
  );
  const result = resolve(candidate);
  const savedResult = resolve({ ...saved, inputDraft: null });
  const display = "error" in result ? savedResult : result;
  const factor = "error" in display ? 1 : display.factor;
  const portions = "error" in display ? recipe.portions! : display.portions;
  const unchanged =
    !candidate.inputDraft &&
    !saved.inputDraft &&
    JSON.stringify(candidate.scaling) === JSON.stringify(saved.scaling);
  const invalid = "error" in result;

  useEffect(() => {
    onPreview(form);
  }, [form, onPreview]);

  function change(next: ScalingForm) {
    setForm(next);
    setFailure("");
  }
  function portionCount(value: number) {
    change({
      ...form,
      method: "portions",
      portions: String(clean(Math.min(1e9, value))),
    });
  }
  async function save() {
    setSaving(true);
    setFailure("");
    try {
      await onSave(candidate);
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  const anchor = form.method === "ingredient" ? form.ingredientId : "";
  const eligible = recipe.ingredients.filter(
    (line) =>
      line.kind === "amount" &&
      line.amount !== null &&
      ingredients.some(({ id }) => id === line.ingredientId),
  );
  const hasAnchor = eligible.some((line) => line.ingredientId === anchor);
  const changeBasis = (ingredientId: string, amount: string, unit: Unit) =>
    change({ ...form, method: "ingredient", ingredientId, amount, unit });

  return (
    <fieldset className="cookbook-scaling" disabled={busy || saving}>
      <legend className="sr-only">Adapter les quantités</legend>
      <div className="cookbook-scaler">
        <div className="cookbook-portion-controls">
          <button
            autoFocus
            type="button"
            className="ghost-button"
            aria-label="Moins de portions"
            disabled={portions <= 1}
            onClick={() => portionCount(Math.max(1, Math.ceil(portions) - 1))}
          >
            −
          </button>
          <span aria-live="polite">
            <strong>{decimalText(portions)}</strong>{" "}
            {portions === 1 ? "portion" : "portions"}
          </span>
          <button
            type="button"
            className="ghost-button"
            aria-label="Plus de portions"
            disabled={portions >= 1e9}
            onClick={() => portionCount(Math.floor(portions) + 1)}
          >
            +
          </button>
          <strong className="cookbook-factor" aria-label="Facteur">
            × {decimalText(factor)}
          </strong>
        </div>
        <div
          className="cookbook-multipliers"
          role="group"
          aria-label="Multiplier la recette"
        >
          {presets.map(([multiplier, label]) => (
            <button
              key={multiplier}
              type="button"
              aria-pressed={!invalid && Math.abs(factor - multiplier) < 1e-8}
              disabled={recipe.portions! * multiplier > 1e9}
              onClick={() => portionCount(recipe.portions! * multiplier)}
            >
              {label}
            </button>
          ))}
        </div>
        {!!eligible.length && (
          <p className="cookbook-tip">
            Ou indiquez ci-dessous la quantité que vous avez d’un ingrédient.
          </p>
        )}
        <div className="actions">
          <button
            type="button"
            className="filled-button"
            disabled={unchanged}
            onClick={() => void save()}
          >
            {saving
              ? "Enregistrement…"
              : invalid
                ? "Enregistrer la saisie incomplète"
                : "Enregistrer"}
          </button>
          <button type="button" className="text-button" onClick={onCancel}>
            Annuler
          </button>
        </div>
        <div id="cookbook-scaling-error">
          <ErrorText>
            {failure ||
              (invalid ? calculationMessage(result.error) : undefined)}
          </ErrorText>
        </div>
      </div>
      <ul className="cookbook-ingredients">
        {recipe.ingredients.map((line) => {
          const ingredient = ingredients.find(
            ({ id }) => id === line.ingredientId,
          );
          const name = ingredient?.name ?? "Ingrédient introuvable";
          if (line.kind !== "amount" || line.amount === null || !ingredient)
            return (
              <li key={line.id}>
                <span>{name}</span>
                <span>
                  {line.kind === "taste" ? "Au goût" : "Quantité non précisée"}
                </span>
              </li>
            );
          const basis = ingredient.id === anchor;
          const unit = basis ? form.unit : line.unit;
          const value = basis
            ? form.amount
            : editableAmount(line.amount * factor);
          const original = quantityText(line, preferences.rounding);
          const changed =
            unit !== line.unit ||
            quantityText(
              { amount: parseAmount(value), unit },
              preferences.rounding,
            ) !== original;
          return (
            <li key={line.id} className={basis ? "cookbook-basis" : undefined}>
              <span>{name}</span>
              <span className="cookbook-inline-amount">
                {changed && <s>{original}</s>}
                <input
                  type="text"
                  inputMode="decimal"
                  maxLength={250}
                  aria-label={`Quantité de ${name}`}
                  aria-invalid={basis && invalid}
                  aria-describedby={
                    basis && invalid ? "cookbook-scaling-error" : undefined
                  }
                  value={value}
                  onChange={(event) =>
                    changeBasis(ingredient.id, event.target.value, unit)
                  }
                />
                {unitLabel(unit)}
              </span>
              {basis && (
                <div className="cookbook-basis-options">
                  <UnitSelect
                    label="Unité utilisée"
                    value={unit}
                    onChange={(unit) => changeBasis(ingredient.id, value, unit)}
                  />
                  <QuantityDetails
                    kitchen={kitchen}
                    update={update}
                    ingredientId={ingredient.id}
                    quantity={{ amount: parseAmount(value), unit }}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {anchor && !hasAnchor && (
        <p className="cookbook-tip">
          L’ingrédient de référence n’est plus disponible.
        </p>
      )}
    </fieldset>
  );
}

export function SessionSummary({
  recipe,
  kitchen,
  session,
}: {
  recipe: Recipe;
  kitchen: Pick<Kitchen, "ingredients" | "preferences">;
  session: CookingSession;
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
  if (scaling.method !== "ingredient") return null;
  const ingredient = kitchen.ingredients.find(
    ({ id }) => id === scaling.ingredientId,
  );
  return (
    ingredient && (
      <p className="small muted">
        {ingredient.name} ·{" "}
        {quantityText(scaling.target, kitchen.preferences.rounding)}
      </p>
    )
  );
}
