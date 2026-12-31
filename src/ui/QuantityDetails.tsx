import type { Update } from "../storage/changes";
import { useEffect, useState } from "react";
import {
  type Quantity,
  type Kitchen,
  type Ingredient,
  type Unit,
  unitLabel,
  parseAmount,
} from "../domain/model";
import {
  conversionTo,
  rateSpecification,
  withIngredientRate,
  householdUnit,
} from "../domain/units";
import { quantityText } from "../domain/display";
import { errorMessage } from "../messages";
import { ErrorText, Modal } from "./common";
export function QuantityDetails({
  quantity,
  ingredientId,
  kitchen,
  update,
  onSaveIngredient,
  targetUnit,
  disabled,
  pending,
  compact = false,
}: {
  quantity: Quantity;
  ingredientId: string | null;
  kitchen: Pick<Kitchen, "ingredients" | "preferences">;
  update?: Update;
  onSaveIngredient?: (ingredient: Ingredient) => Promise<void>;
  targetUnit?: Unit;
  disabled?: boolean;
  pending?: boolean;
  compact?: boolean;
}) {
  const ingredient = kitchen.ingredients.find((i) => i.id === ingredientId);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const spec =
    ingredient && rateSpecification(ingredient, quantity.unit, targetUnit);
  const rate = ingredient?.conversionRates.find(
    (r) => spec && r.from === spec.from && r.to === spec.to,
  );
  useEffect(() => {
    setValue(rate ? String(rate.factor) : "");
    setError("");
    setEditing(false);
  }, [ingredientId, spec?.from, spec?.to, rate?.factor]);
  if (!ingredient) return null;
  const base = targetUnit ?? ingredient.defaultUnit;
  const converted = conversionTo(
    quantity,
    base,
    ingredient,
    kitchen.preferences.measures,
    true,
  );
  const alternate = quantity.unit !== base;
  const missing =
    alternate &&
    "error" in converted &&
    converted.error === "missing-definition";
  const householdMeasure = householdUnit(quantity.unit) ? quantity.unit : null;
  const automatic =
    ingredient.defaultUnit === "ml" &&
    base === "ml" &&
    householdMeasure !== null;
  const equivalent =
    alternate && !("error" in converted)
      ? quantityText(converted, kitchen.preferences.rounding)
      : null;
  async function saveRate() {
    if ((!update && !onSaveIngredient) || !ingredient || !spec) return;
    const factor = parseAmount(value);
    if (factor === null) {
      setError("Entrez un taux de conversion supérieur à zéro.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (onSaveIngredient)
        await onSaveIngredient(
          withIngredientRate(ingredient, { ...spec, factor }),
        );
      else if (update)
        await update((k) => {
          const current = k.ingredients.find((i) => i.id === ingredientId);
          if (!current) throw new Error("Cet ingrédient est introuvable.");
          return {
            ingredients: {
              put: [withIngredientRate(current, { ...spec, factor })],
            },
          };
        });
      setEditing(false);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  const missingWarning = missing && (
    <p className="warning">
      Conversion vers {unitLabel(base)} à préciser. Les quantités dans la même
      unité peuvent être additionnées; les comparaisons entre unités restent à
      vérifier.
    </p>
  );
  const rateEditor =
    (update || onSaveIngredient) &&
    spec &&
    !automatic &&
    (missing || editing) ? (
      <div className="form-stack conversion-input">
        <label>
          Conversion pour {ingredient.name} : 1 {unitLabel(spec.from)} en{" "}
          {unitLabel(spec.to)}
          <input
            data-autofocus={compact ? "" : undefined}
            type="text"
            maxLength={250}
            value={value}
            aria-invalid={!!error}
            onChange={(e) => {
              setValue(e.target.value);
              setError("");
            }}
            onKeyDown={(event) => {
              if (compact && event.key === "Enter") {
                event.preventDefault();
                if (!busy) void saveRate();
              }
            }}
          />
        </label>
        <button
          type="button"
          className="ghost-button"
          disabled={busy}
          onClick={() => void saveRate()}
        >
          {busy ? "Enregistrement…" : "Enregistrer la conversion"}
        </button>
        <p className="muted">
          Ce taux est propre à cet ingrédient et sert aussi aux quantités
          existantes.
        </p>
      </div>
    ) : null;

  if (compact) {
    if (!equivalent && !missing && !rate) return null;
    return (
      <div className="ingredient-conversion">
        {(equivalent || missing) && (
          <p>
            <span className="conversion-wide-label">
              {equivalent ? "Équivalent" : "Conversion à préciser"}
            </span>
            <span className="conversion-short-label">
              {equivalent ? "Équiv." : "À préciser"}
            </span>
            {equivalent && ` · ${equivalent}`}
          </p>
        )}
        <button
          type="button"
          className="text-button"
          aria-label={
            equivalent
              ? `Conversion pour ${ingredient.name} (Équivalent · ${equivalent})`
              : `${missing ? "Conversion à préciser" : "Conversion"} pour ${ingredient.name}`
          }
          aria-haspopup="dialog"
          disabled={disabled}
          aria-disabled={pending || undefined}
          onClick={() => {
            if (!pending) setEditing(true);
          }}
        >
          <span className="conversion-action-label">Conversion</span>
          <span className="conversion-action-compact">
            {equivalent
              ? `Équiv. · ${equivalent}`
              : missing
                ? "À préciser"
                : "Conversion"}
          </span>
        </button>
        {editing && (
          <Modal
            title={`Conversion · ${ingredient.name}`}
            onClose={() => {
              if (!busy) setEditing(false);
            }}
          >
            <div className="form-stack">
              {missingWarning}
              {automatic ? (
                <p>
                  Mesure de Ma cuisine · 1 {unitLabel(householdMeasure)} ={" "}
                  {kitchen.preferences.measures[
                    householdMeasure
                  ].toLocaleString("fr-CA", {
                    maximumSignificantDigits: 12,
                  })}{" "}
                  ml. Ce volume se règle sous « Tasses et cuillères ».
                </p>
              ) : (
                (rateEditor ??
                (!missing && (
                  <p>
                    Cet équivalent est calculé à partir des conversions de cet
                    ingrédient.
                  </p>
                )))
              )}
              <ErrorText>{error}</ErrorText>
            </div>
          </Modal>
        )}
      </div>
    );
  }

  return (
    <div className="quantity-definition small">
      {equivalent && (
        <p>
          Équivalent : {equivalent}.{automatic && " Mesure de Ma cuisine."}
        </p>
      )}
      {missingWarning}
      {rateEditor}
      {update && alternate && rate && !automatic && !missing && !editing && (
        <button
          type="button"
          className="text-button"
          onClick={() => setEditing(true)}
        >
          Modifier la conversion
        </button>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
