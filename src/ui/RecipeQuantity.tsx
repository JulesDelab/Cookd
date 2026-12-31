import { useId } from "react";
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
  onNext,
}: {
  line: FormLine;
  kitchen: Kitchen;
  update: Update;
  onChange: (changes: Partial<FormLine>) => void;
  onClose: () => void;
  onNext: () => void;
}) {
  const name = kitchen.ingredients.find(
    ({ id }) => id === line.ingredientId,
  )?.name;
  const amount = line.kind === "amount" ? parseAmount(line.amount) : null;
  const setTaste = () => onChange({ amount: "", kind: "taste" });
  const setAmount = (amount: string) => onChange({ amount, kind: "amount" });
  return (
    <Modal
      title={name ? "Quantité · " + name : "Quantité"}
      onClose={onClose}
      dismissBackdrop
      className="cookbook-dialog cookbook-quantity-dialog"
    >
      <QuantityControls
        value={line.kind === "taste" ? "" : line.amount}
        unit={line.unit}
        onAmount={setAmount}
        onUnit={(unit) => onChange({ unit })}
        onClear={setTaste}
        onEnter={onNext}
        placeholder={line.kind === "taste" ? "Au goût" : undefined}
        clearLabel="Au goût (effacer la quantité)"
        cleared={line.kind === "taste"}
      />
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
        <button type="button" className="filled-button" onClick={onClose}>
          Terminé
        </button>
      </div>
    </Modal>
  );
}

export function QuantityControls({
  value,
  unit,
  onAmount,
  onUnit,
  onClear,
  onEnter,
  placeholder = "Ex. : 1/2",
  clearLabel,
  cleared,
  disabled,
}: {
  value: string;
  unit: Unit;
  onAmount: (value: string) => void;
  onUnit: (unit: Unit) => void;
  onClear: () => void;
  onEnter: () => void;
  placeholder?: string;
  clearLabel?: string;
  cleared?: boolean;
  disabled?: boolean;
}) {
  const errorId = useId();
  const amount = parseAmount(value);
  const invalid = !!value.trim() && amount === null;
  const quick =
    unit === "g" || unit === "ml"
      ? metric
      : householdUnit(unit)
        ? fractions
        : counted;

  function adjust(direction: number) {
    const next = clean((amount ?? 0) + direction * increments[unit]);
    if (next > 0) onAmount(String(next).replace(".", ","));
    else onClear();
  }

  return (
    <>
      <div className="cookbook-stepper">
        <button
          type="button"
          className="ghost-button"
          aria-label="Diminuer"
          disabled={disabled}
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
          placeholder={placeholder}
          aria-invalid={invalid}
          aria-describedby={errorId}
          value={value}
          disabled={disabled}
          onChange={(event) => onAmount(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            onEnter();
          }}
        />
        <button
          type="button"
          className="ghost-button"
          aria-label="Augmenter"
          disabled={
            disabled || (amount !== null && amount + increments[unit] > 1e12)
          }
          onClick={() => adjust(1)}
        >
          +
        </button>
      </div>
      <div id={errorId}>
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
            disabled={disabled}
            onClick={() => onAmount(value)}
          >
            {value}
          </button>
        ))}
      </div>
      {clearLabel && (
        <button
          type="button"
          className="cookbook-taste-option"
          aria-pressed={cleared}
          disabled={disabled}
          onClick={onClear}
        >
          {clearLabel}
        </button>
      )}
      <div
        className="cookbook-options cookbook-unit-options"
        role="group"
        aria-label="Unité"
      >
        {units.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === unit}
            disabled={disabled}
            onClick={() => onUnit(option)}
          >
            {unitLabel(option)}
          </button>
        ))}
      </div>
    </>
  );
}
