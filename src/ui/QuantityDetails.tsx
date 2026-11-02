import type { Update } from "../storage/changes";
import { useEffect, useState } from "react";
import {
  type Quantity,
  type Kitchen,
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
import { ErrorText } from "./common";
import { ingredientChanges } from "../storage/ingredientChanges";
export function QuantityDetails({
  quantity,
  ingredientId,
  kitchen,
  update,
}: {
  quantity: Quantity;
  ingredientId: string | null;
  kitchen: Kitchen;
  update?: Update;
}) {
  const ingredient = kitchen.ingredients.find((i) => i.id === ingredientId);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const spec = ingredient && rateSpecification(ingredient, quantity.unit);
  const rate = ingredient?.conversionRates.find(
    (r) => spec && r.from === spec.from && r.to === spec.to,
  );
  useEffect(() => {
    setValue(rate ? String(rate.factor) : "");
    setError("");
    setEditing(false);
  }, [ingredientId, spec?.from, spec?.to, rate?.factor]);
  if (!ingredient) return null;
  const base = ingredient.defaultUnit;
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
  const automatic = base === "ml" && householdUnit(quantity.unit);
  async function saveRate() {
    if (!update || !ingredient || !spec) return;
    const factor = parseAmount(value);
    if (factor === null) {
      setError("Entrez un taux de conversion supérieur à zéro.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await update((k) => {
        const index = k.ingredients.findIndex((i) => i.id === ingredientId);
        if (index < 0) throw new Error("Cet ingrédient est introuvable.");
        return ingredientChanges(
          k,
          withIngredientRate(k.ingredients[index], {
            ...spec,
            factor,
          }),
        );
      });
      setEditing(false);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="quantity-definition small">
      {alternate && !("error" in converted) && (
        <p>
          Équivalent : {quantityText(converted, kitchen.preferences.rounding)}.
          {automatic && " Mesure de Ma cuisine."}
        </p>
      )}
      {missing && (
        <p className="warning">
          Conversion vers {unitLabel(base)} à préciser. Les quantités dans la
          même unité peuvent être additionnées; les comparaisons entre unités
          restent à vérifier.
        </p>
      )}
      {update && spec && !automatic && (missing || editing) && (
        <div className="form-stack conversion-input">
          <label>
            Conversion pour {ingredient.name} : 1 {unitLabel(spec.from)} en{" "}
            {unitLabel(spec.to)}
            <input
              type="text"
              inputMode="decimal"
              maxLength={250}
              value={value}
              aria-invalid={!!error}
              onChange={(e) => {
                setValue(e.target.value);
                setError("");
              }}
            />
          </label>
          <button
            type="button"
            className="secondary"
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
      )}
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
