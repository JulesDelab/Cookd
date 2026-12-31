import { useId, useRef, useState } from "react";
import {
  type FormLine,
  type Ingredient,
  type Kitchen,
  type Quantity,
  type Unit,
  units,
  parseAmount,
  parseNumber,
  unitLabel,
} from "../domain/model";
import { quantityText } from "../domain/display";
import {
  clean,
  conversionFactor,
  conversionTo,
  householdUnit,
  rateSpecification,
  withIngredientRate,
} from "../domain/units";
import { errorMessage } from "../messages";
import { ErrorText, Modal } from "./common";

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

type QuantityMode = "recipe" | "pantry" | "optional" | "required" | "portions";

export type QuantityCommit = {
  quantity: Quantity;
  value: string;
  toTaste: boolean;
  ingredient?: Ingredient;
};

function parseQuantity(value: string, allowZero: boolean) {
  return allowZero && parseNumber(value) === 0 ? 0 : parseAmount(value);
}

export function QuantityDialog({
  title,
  initial,
  ingredient: originalIngredient,
  creatingIngredient,
  sourceUnit,
  preferences,
  mode,
  onClose,
  onSave,
}: {
  title: string;
  initial: { value: string; unit: Unit; toTaste?: boolean };
  ingredient?: Ingredient;
  creatingIngredient?: boolean;
  sourceUnit?: Unit;
  preferences: Kitchen["preferences"];
  mode: QuantityMode;
  onClose: () => void;
  onSave: (result: QuantityCommit, advance: boolean) => void | Promise<void>;
}) {
  const [value, setValue] = useState(initial.value);
  const [unit, setUnit] = useState(initial.unit);
  const [toTaste, setToTaste] = useState(initial.toTaste ?? false);
  const [rates, setRates] = useState<Partial<Record<Unit, string>>>({});
  const [editingRate, setEditingRate] = useState<Unit>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const allowZero = mode === "pantry";
  const trimmed = value.trim();
  const amount = toTaste
    ? null
    : trimmed
      ? parseQuantity(value, allowZero)
      : allowZero
        ? 0
        : null;
  const { measures, rounding } = preferences;
  const ingredient =
    creatingIngredient && originalIngredient
      ? {
          ...originalIngredient,
          defaultUnit: householdUnit(unit)
            ? ("ml" as const)
            : unit === "package"
              ? originalIngredient.defaultUnit
              : unit,
        }
      : originalIngredient;
  let draftIngredient = ingredient;
  let rateError = "";
  for (const [fromUnit, raw] of Object.entries(rates)) {
    if (!raw.trim() || (creatingIngredient && fromUnit !== unit)) continue;
    const spec = ingredient && rateSpecification(ingredient, fromUnit as Unit);
    const factor = parseAmount(raw);
    if (factor === null) {
      rateError =
        "Entrez un taux de conversion supérieur à zéro pour " +
        unitLabel(fromUnit as Unit) +
        ".";
    } else if (draftIngredient && spec) {
      const existing = draftIngredient.conversionRates.find(
        (rate) => rate.from === spec.from && rate.to === spec.to,
      );
      if (existing?.factor !== factor)
        draftIngredient = withIngredientRate(draftIngredient, {
          ...spec,
          factor,
        });
    }
  }
  const base = ingredient?.defaultUnit;
  const converted =
    base && amount !== null && amount > 0 && unit !== base
      ? conversionTo({ amount, unit }, base, draftIngredient, measures)
      : undefined;
  const conversionUnits = new Set(sourceUnit ? [unit, sourceUnit] : [unit]);

  function changeAmount(next: string) {
    setValue(next);
    setToTaste(false);
    setError("");
  }

  async function confirm(advance = false) {
    if (saving.current) return;
    if (!toTaste && amount === null && (trimmed || mode !== "optional")) {
      setError(
        mode === "portions"
          ? "Entrez un nombre de portions positif."
          : "Entrez une quantité valide.",
      );
      return;
    }
    if (rateError) {
      setError(rateError);
      return;
    }
    if (converted && "error" in converted) {
      setError(
        converted.error === "missing-definition"
          ? "Indiquez la conversion vers l’unité par défaut (" +
              unitLabel(base!) +
              ")."
          : "La quantité convertie dépasse la limite permise.",
      );
      return;
    }
    if (
      sourceUnit &&
      base &&
      conversionFactor(sourceUnit, base, draftIngredient, measures) === null
    ) {
      setError(
        "Indiquez la conversion de " +
          unitLabel(sourceUnit) +
          " vers l’unité par défaut (" +
          unitLabel(base) +
          ").",
      );
      return;
    }
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      await onSave(
        {
          quantity: { amount, unit },
          value: toTaste ? "" : trimmed,
          toTaste,
          ingredient:
            creatingIngredient || draftIngredient !== ingredient
              ? draftIngredient
              : undefined,
        },
        advance,
      );
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal
      title={title}
      onClose={() => {
        if (!saving.current) onClose();
      }}
      dismissBackdrop
      className="cookbook-dialog cookbook-quantity-dialog"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void confirm();
        }}
        aria-busy={busy}
      >
        <QuantityControls
          value={value}
          unit={unit}
          onAmount={changeAmount}
          onUnit={(next) => {
            setUnit(next);
            setError("");
          }}
          onClear={() => {
            changeAmount("");
            if (mode === "recipe") setToTaste(true);
          }}
          onEnter={() => void confirm(true)}
          allowZero={allowZero}
          showUnits={mode !== "portions"}
          placeholder={toTaste ? "Au goût" : undefined}
          clearLabel={
            mode === "recipe"
              ? "Au goût (effacer la quantité)"
              : mode === "optional"
                ? "Effacer la quantité"
                : undefined
          }
          cleared={mode === "recipe" ? toTaste : !trimmed}
          disabled={busy}
        />
        {!toTaste &&
          mode === "recipe" &&
          amount !== null &&
          householdUnit(unit) && (
            <p className="cookbook-tip">
              Mesure de Ma cuisine ·{" "}
              {quantityText(
                { amount: amount * measures[unit], unit: "ml" },
                rounding,
              )}
            </p>
          )}
        {converted && !("error" in converted) && (
          <p className="cookbook-tip">
            Équivalent : {quantityText(converted, rounding)}.
          </p>
        )}
        {ingredient &&
          !toTaste &&
          [...conversionUnits].map((from) => {
            const spec = rateSpecification(ingredient, from);
            if (
              !spec ||
              (base === "ml" && householdUnit(from)) ||
              (from === "package" && ingredient.packageAmount !== null)
            )
              return null;
            const directRate = ingredient.conversionRates.find(
              (rate) => rate.from === spec.from && rate.to === spec.to,
            );
            const missing =
              amount !== null &&
              amount !== 0 &&
              conversionFactor(
                from,
                ingredient.defaultUnit,
                ingredient,
                measures,
              ) === null;
            if (missing || editingRate === from || rates[from] !== undefined)
              return (
                <div key={from} className="form-stack conversion-input">
                  <label>
                    Conversion pour {ingredient.name} : 1 {unitLabel(spec.from)}{" "}
                    en {unitLabel(spec.to)}
                    <input
                      type="text"
                      inputMode="decimal"
                      maxLength={250}
                      value={rates[from] ?? directRate?.factor.toString() ?? ""}
                      disabled={busy}
                      onChange={(event) => {
                        const raw = event.target.value;
                        setRates((current) => ({ ...current, [from]: raw }));
                        setError("");
                      }}
                    />
                  </label>
                  <p className="muted">
                    Ce taux s’applique aussi aux autres quantités de cet
                    ingrédient.
                  </p>
                </div>
              );
            return (
              directRate &&
              from === unit && (
                <button
                  key={from}
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() => setEditingRate(from)}
                >
                  Modifier la conversion
                </button>
              )
            );
          })}
        <ErrorText>{error}</ErrorText>
        <div className="actions">
          <button type="submit" className="filled-button" disabled={busy}>
            {busy ? "Enregistrement…" : "Terminé"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function QuantityControls({
  value,
  unit,
  onAmount,
  onUnit,
  onClear,
  onEnter,
  allowZero,
  showUnits,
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
  allowZero: boolean;
  showUnits: boolean;
  placeholder?: string;
  clearLabel?: string;
  cleared?: boolean;
  disabled?: boolean;
}) {
  const errorId = useId();
  const amount = parseQuantity(value, allowZero);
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
          aria-label={showUnits ? "Quantité" : "Nombre de portions"}
          placeholder={placeholder}
          aria-invalid={invalid}
          aria-describedby={errorId}
          value={value}
          disabled={disabled}
          onChange={(event) => onAmount(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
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
      {showUnits && (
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
      )}
    </>
  );
}
