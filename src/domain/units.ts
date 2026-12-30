import {
  type Ingredient,
  type Kitchen,
  type Unit,
  type Quantity,
  type IngredientRate,
  type BaseUnit,
  units,
  positive,
  defaultPreferences,
} from "./model";
type Conversion =
  | { amount: number; unit: Unit }
  | {
      error: "missing-quantity" | "missing-definition" | "too-large";
      unit: Unit;
    };
export const clean = (n: number) => Number(n.toPrecision(12));

// Sum the unrounded conversions before comparing totals. Compensate for
// small terms that would otherwise be lost when added to a much larger one.
export function quantityTotal(values: number[]) {
  let sum = 0,
    correction = 0;
  for (const value of values) {
    const term = value - correction;
    const next = sum + term;
    correction = next - sum - term;
    sum = next;
  }
  return sum;
}

// Compare at the scale of the actual operands, without a fixed minimum amount.
export function quantityDifference(a: number, b: number) {
  const delta = a - b;
  return Math.abs(delta) <= 8 * Number.EPSILON * Math.max(a, b)
    ? 0
    : Number(delta.toPrecision(15));
}

export type Measures = Kitchen["preferences"]["measures"];
export const householdUnit = (unit: Unit): unit is "cup" | "tbsp" | "tsp" =>
  unit === "cup" || unit === "tbsp" || unit === "tsp";
function graph(ingredient: Ingredient | undefined, measures: Measures) {
  if (!ingredient) return [];
  const rates: IngredientRate[] = [];
  if (ingredient.packageAmount !== null)
    rates.push({
      from: "package",
      to: ingredient.defaultUnit,
      factor: ingredient.packageAmount,
    });
  rates.push(
    ...ingredient.conversionRates.filter(
      (r) =>
        !(
          ingredient.packageAmount !== null &&
          (r.from === "package" || r.to === "package")
        ) &&
        !(
          ingredient.defaultUnit === "ml" &&
          ((householdUnit(r.from) && r.to === "ml") ||
            (r.from === "ml" && householdUnit(r.to)))
        ),
    ),
  );
  if (ingredient.defaultUnit === "ml")
    for (const from of ["cup", "tbsp", "tsp"] as const)
      rates.push({ from, to: "ml", factor: measures[from] });
  return rates;
}
export function conversionFactor(
  from: Unit,
  to: Unit,
  ingredient: Ingredient | undefined,
  measures: Measures,
): number | null {
  if (from === to) return 1;
  const edges = graph(ingredient, measures);
  const pending: [Unit, number][] = [[from, 1]],
    seen = new Set<Unit>([from]);
  for (let n = 0; n < pending.length; n++) {
    const [unit, factor] = pending[n];
    for (const r of edges) {
      const next = r.from === unit ? r.to : r.to === unit ? r.from : null;
      if (!next || seen.has(next)) continue;
      const value = factor * (r.from === unit ? r.factor : 1 / r.factor);
      if (!Number.isFinite(value) || value <= 0) continue;
      if (next === to) return value;
      seen.add(next);
      pending.push([next, value]);
    }
  }
  return null;
}
function initial(q: Quantity, allowZero: boolean): Conversion {
  if (
    q.amount === null ||
    !Number.isFinite(q.amount) ||
    q.amount < 0 ||
    (!allowZero && q.amount === 0)
  )
    return { error: "missing-quantity", unit: q.unit };
  const { amount, unit } = q;
  return !Number.isFinite(amount) || amount > 1e12
    ? { error: "too-large", unit: q.unit }
    : { amount, unit };
}
export function conversionTo(
  q: Quantity,
  target: Unit,
  ingredient: Ingredient | undefined,
  measures: Measures = defaultPreferences().measures,
  allowZero = false,
): Conversion {
  const start = initial(q, allowZero);
  if ("error" in start) return start;
  const factor = conversionFactor(start.unit, target, ingredient, measures);
  if (factor === null) return { error: "missing-definition", unit: q.unit };
  const amount = start.amount * factor;
  return !Number.isFinite(amount) || amount > 1e12
    ? { error: "too-large", unit: q.unit }
    : { amount, unit: target };
}
function targetUnit(
  ingredient: Ingredient | undefined,
  measures: Measures,
): BaseUnit | null {
  const unit = ingredient?.defaultUnit;
  if (unit === "g" || unit === "ml") return unit;
  if (unit === "piece") {
    if (conversionFactor("piece", "g", ingredient, measures) !== null)
      return "g";
    if (conversionFactor("piece", "ml", ingredient, measures) !== null)
      return "ml";
    return "piece";
  }
  return null;
}

export function quantityGroupUnit(
  unit: Unit,
  ingredient: Ingredient,
  measures: Measures,
): Unit {
  const preferred = targetUnit(ingredient, measures);
  return (
    [preferred, ...units].find(
      (candidate): candidate is Unit =>
        candidate !== null &&
        conversionFactor(unit, candidate, ingredient, measures) !== null,
    ) ?? unit
  );
}
export function convertQuantity(
  q: Quantity,
  allowZero = false,
  measures: Measures = defaultPreferences().measures,
  ingredient?: Ingredient,
): Conversion {
  const start = initial(q, allowZero);
  if ("error" in start) return start;
  const target = targetUnit(ingredient, measures);
  const candidates: Unit[] = [
    ...new Set<Unit>(
      target ? [target, "g", "ml", "piece"] : ["g", "ml", "piece"],
    ),
  ];
  for (const unit of candidates) {
    const result = conversionTo(q, unit, ingredient, measures, allowZero);
    if (!("error" in result) || result.error !== "missing-definition")
      return result;
  }
  if (["g", "ml", "piece"].includes(start.unit))
    return { amount: clean(start.amount), unit: start.unit };
  return { error: "missing-definition", unit: q.unit };
}
export function calculationQuantity(
  q: Quantity,
  measures: Measures = defaultPreferences().measures,
  allowZero = false,
  ingredient?: Ingredient,
): Conversion {
  const converted = convertQuantity(q, allowZero, measures, ingredient);
  return "error" in converted && converted.error === "missing-definition"
    ? initial(q, allowZero)
    : converted;
}
export function rateSpecification(
  ingredient: Ingredient,
  alternate: Unit,
  base: Unit = ingredient.defaultUnit,
): { from: Unit; to: Unit } | null {
  if (alternate === base) return null;
  return base === "piece" && (alternate === "g" || alternate === "ml")
    ? { from: base, to: alternate }
    : { from: alternate, to: base };
}
export function withIngredientRate(
  ingredient: Ingredient,
  rate: IngredientRate,
): Ingredient {
  return {
    ...ingredient,
    conversionRates: [
      ...ingredient.conversionRates.filter(
        (r) =>
          !(
            (r.from === rate.from && r.to === rate.to) ||
            (r.from === rate.to && r.to === rate.from)
          ),
      ),
      rate,
    ],
  };
}
export function combineQuantities(
  quantities: Quantity[],
  measures: Measures = defaultPreferences().measures,
  ingredient?: Ingredient,
): (Quantity & { amount: number }) | Extract<Conversion, { error: string }> {
  const first = quantities[0];
  if (!first) return { error: "missing-quantity", unit: "g" };
  const same = quantities.every((q) => q.unit === first.unit);
  let total = 0;
  if (same) {
    for (const q of quantities) {
      if (!positive(q.amount))
        return { error: "missing-quantity", unit: q.unit };
      total += q.amount;
    }
  } else {
    const firstValue = calculationQuantity(first, measures, false, ingredient);
    if ("error" in firstValue) return firstValue;
    for (const q of quantities) {
      const value = conversionTo(q, firstValue.unit, ingredient, measures);
      if ("error" in value) return value;
      total += value.amount;
    }
    total /= firstValue.amount / first.amount!;
  }
  return !Number.isFinite(total) || total > 1e12
    ? { error: "too-large", unit: first.unit }
    : {
        amount: clean(total),
        unit: first.unit,
      };
}
