import {
  type FormLine,
  type Kitchen,
  type Unit,
  units,
  parseAmount,
  unitLabel,
} from "../domain/model";
import { quantityText } from "../domain/display";
import { clean, householdUnit } from "../domain/units";
import type { Update } from "../storage/changes";
import { ErrorText, Modal } from "./common";
import { QuantityDetails } from "./QuantityDetails";

const increments: Record<Unit, number> = {
  g: 10,
  ml: 10,
  piece: 1,
  package: 1,
  cup: 0.25,
  tbsp: 0.5,
  tsp: 0.25,
};
const metric = ["50", "100", "200", "250", "500"];
const counted = ["1", "2", "3", "4", "6"];
const fractions = ["¼", "⅓", "½", "¾", "1", "2"];

export function recipeQuantityLabel(line: FormLine) {
  if (line.kind === "taste") return "Au goût";
  const amount = parseAmount(line.amount);
  return amount === null
    ? line.amount.trim()
      ? "À corriger"
      : "Quantité"
    : line.amount.trim() + " " + unitLabel(line.unit, amount);
}

export function RecipeQuantity({
  line,
  kitchen,
  update,
  onChange,
  onClose,
  onRemove,
  onNext,
}: {
  line: FormLine;
  kitchen: Kitchen;
  update: Update;
  onChange: (changes: Partial<FormLine>) => void;
  onClose: () => void;
  onRemove: () => void;
  onNext: () => void;
}) {
  const name = kitchen.ingredients.find(
    ({ id }) => id === line.ingredientId,
  )?.name;
  const amount = line.kind === "amount" ? parseAmount(line.amount) : null;
  const invalid =
    line.kind === "amount" && !!line.amount.trim() && amount === null;
  const quick =
    line.unit === "g" || line.unit === "ml"
      ? metric
      : householdUnit(line.unit)
        ? fractions
        : counted;
  const setTaste = () => onChange({ amount: "", kind: "taste" });
  const setAmount = (amount: string) => onChange({ amount, kind: "amount" });
  function adjust(direction: number) {
    const next = clean((amount ?? 0) + direction * increments[line.unit]);
    if (next > 0) setAmount(String(next).replace(".", ","));
    else setTaste();
  }
  return (
    <Modal
      title={name ? "Quantité · " + name : "Quantité"}
      onClose={onClose}
      dismissBackdrop
      className="cookbook-dialog cookbook-quantity-dialog"
    >
      <div className="cookbook-stepper">
        <button
          type="button"
          className="secondary"
          aria-label="Diminuer"
          onClick={() => adjust(-1)}
        >
          −
        </button>
        <input
          data-autofocus
          type="text"
          inputMode="decimal"
          maxLength={250}
          aria-label="Quantité"
          placeholder={line.kind === "taste" ? "Au goût" : "Ex. : 1/2"}
          aria-invalid={invalid}
          aria-describedby="cookbook-quantity-error"
          value={line.kind === "taste" ? "" : line.amount}
          onChange={(event) => setAmount(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            onNext();
          }}
        />
        <button
          type="button"
          className="secondary"
          aria-label="Augmenter"
          disabled={amount !== null && amount + increments[line.unit] > 1e12}
          onClick={() => adjust(1)}
        >
          +
        </button>
      </div>
      <div id="cookbook-quantity-error">
        <ErrorText>
          {invalid
            ? "Quantité non reconnue. Essayez 2, 1,5 ou 1 1/2."
            : undefined}
        </ErrorText>
      </div>
      <div
        className="cookbook-options"
        role="group"
        aria-label="Quantités rapides"
      >
        {quick.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={amount !== null && amount === parseAmount(value)}
            onClick={() => setAmount(value)}
          >
            {value}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="cookbook-taste-option"
        aria-pressed={line.kind === "taste"}
        onClick={setTaste}
      >
        Au goût (effacer la quantité)
      </button>
      <div
        className="cookbook-options cookbook-unit-options"
        role="group"
        aria-label="Unité"
      >
        {units.map((unit) => (
          <button
            key={unit}
            type="button"
            aria-pressed={unit === line.unit}
            onClick={() => onChange({ unit })}
          >
            {unitLabel(unit)}
          </button>
        ))}
      </div>
      {line.kind === "amount" && (
        <>
          {amount !== null && householdUnit(line.unit) && (
            <p className="cookbook-tip">
              Mesure de Ma cuisine ·{" "}
              {quantityText(
                {
                  amount: amount * kitchen.preferences.measures[line.unit],
                  unit: "ml",
                },
                kitchen.preferences.rounding,
              )}
            </p>
          )}
          {name ? (
            <QuantityDetails
              update={update}
              kitchen={kitchen}
              ingredientId={line.ingredientId}
              quantity={{ unit: line.unit, amount }}
            />
          ) : (
            <p className="cookbook-tip">
              Choisissez ou créez l’ingrédient pour enregistrer une conversion.
            </p>
          )}
        </>
      )}
      <div className="actions">
        <button type="button" className="text-button danger" onClick={onRemove}>
          Supprimer l’ingrédient
        </button>
        <button type="button" className="primary" onClick={onClose}>
          Terminé
        </button>
      </div>
    </Modal>
  );
}
