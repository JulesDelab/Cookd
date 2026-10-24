import {
  type Ingredient,
  type Kitchen,
  type Unit,
  type BaseUnit,
  type Quantity,
  type ConversionSnapshot,
  type PackageDefinition,
  positive,
} from "./model";
export type Conversion =
  | { amount: number; unit: BaseUnit }
  | {
      error: "missing-quantity" | "missing-definition" | "too-large";
      unit: Unit;
    };
export const clean = (n: number) => Number(n.toPrecision(12));
export function samePackageDefinition(
  a: PackageDefinition | null,
  b: PackageDefinition | null,
): boolean {
  if (!a || !b) return a === b;
  const sameContent = (
    x: PackageDefinition["usableContent"],
    y: PackageDefinition["usableContent"],
  ) => (!x || !y ? x === y : x.amount === y.amount && x.unit === y.unit);
  return (
    a.id === b.id &&
    a.label === b.label &&
    a.basis === b.basis &&
    sameContent(a.netContent, b.netContent) &&
    sameContent(a.usableContent, b.usableContent)
  );
}
// Capture only when the user chooses a unit/definition. Calculations never read mutable defaults.
export function captureConversion(
  unit: Unit,
  ingredient: Ingredient | undefined,
  measures: Kitchen["preferences"]["measures"],
): ConversionSnapshot | null {
  if (unit === "g" || unit === "kg" || unit === "ml" || unit === "l")
    return null;
  if (unit === "piece")
    return positive(ingredient?.pieceWeightG)
      ? {
          sourceUnit: unit,
          factor: ingredient.pieceWeightG,
          baseUnit: "g",
          package: null,
          pieceWeightG: ingredient.pieceWeightG,
        }
      : null;
  if (unit === "package") {
    const pack = ingredient?.purchasePackage;
    if (!pack?.usableContent) return null;
    const content = pack.usableContent;
    const pieceWeight =
      content.unit === "piece" ? (ingredient?.pieceWeightG ?? null) : null;
    return {
      sourceUnit: unit,
      factor: content.amount * (pieceWeight || 1),
      baseUnit: pieceWeight ? "g" : content.unit,
      package: structuredClone(pack),
      pieceWeightG: pieceWeight,
    };
  }
  return positive(measures[unit])
    ? {
        sourceUnit: unit,
        factor: measures[unit],
        baseUnit: "ml",
        package: null,
        pieceWeightG: null,
      }
    : null;
}
export function convertQuantity(q: Quantity, allowZero = false): Conversion {
  if (
    q.amount === null ||
    !Number.isFinite(q.amount) ||
    q.amount < 0 ||
    (!allowZero && q.amount === 0)
  )
    return { error: "missing-quantity", unit: q.unit };
  let amount = q.amount,
    unit: BaseUnit;
  switch (q.unit) {
    case "g":
      unit = "g";
      break;
    case "kg":
      unit = "g";
      amount *= 1000;
      break;
    case "ml":
      unit = "ml";
      break;
    case "l":
      unit = "ml";
      amount *= 1000;
      break;
    default:
      if (q.conversionSnapshot?.sourceUnit === q.unit) {
        unit = q.conversionSnapshot.baseUnit;
        amount *= q.conversionSnapshot.factor;
      } else if (q.unit === "piece") unit = "piece";
      else return { error: "missing-definition", unit: q.unit };
  }
  return !Number.isFinite(amount) || amount > 1e12
    ? { error: "too-large", unit: q.unit }
    : { amount: clean(amount), unit };
}
export function preferredPurchase(
  ingredient: Ingredient,
  measures: Kitchen["preferences"]["measures"],
) {
  const unit = ingredient.purchasePackage ? "package" : "piece";
  return {
    unit,
    converted: convertQuantity({
      amount: 1,
      unit,
      conversionSnapshot: captureConversion(unit, ingredient, measures),
    }),
  };
}
export function combineQuantities(quantities: Quantity[]): Conversion {
  let total = 0,
    base: BaseUnit | undefined;
  for (const q of quantities) {
    const c = convertQuantity(q);
    if ("error" in c) return c;
    if (base && c.unit !== base)
      return { error: "missing-definition", unit: q.unit };
    base = c.unit;
    total += c.amount;
  }
  return convertQuantity({
    amount: clean(total),
    unit: base || "g",
    conversionSnapshot: null,
  });
}
