import {
  type Kitchen,
  type Ingredient,
  type Unit,
  type Quantity,
  type PantryItem,
  label,
} from "./model";
import {
  calculationQuantity,
  preferredPurchase,
  type Measures,
  conversionTo,
} from "./units";
import {
  resolveSession,
  type CookingRecipe,
  type SessionIssue,
} from "./sessions";
export type ShoppingKitchen = Pick<
  Kitchen,
  "ingredients" | "pantry" | "selection" | "checked" | "preferences"
> & {
  recipes: CookingRecipe[];
};
export interface CalculationIssue {
  code:
    | SessionIssue
    | "missing-ingredient"
    | "incompatible-stock"
    | "incompatible-requirements";
  ingredientId?: string;
  recipeId?: string;
  unit?: Unit;
  quantity?: Quantity;
  quantities?: Quantity[];
}
export interface ShoppingRow {
  key: string;
  ingredient: Ingredient;
  unit: Unit;
  sources: Quantity[];
  required: number;
  available: number;
  // Uncovered by known stock. Only a confirmed shortage when stockKnown is true.
  shortage: number;
  stockKnown: boolean;
  stockState:
    | "measured"
    | "available"
    | "low"
    | "unavailable"
    | "unknown"
    | "not-subtracted";
  purchaseCount?: number;
  remaining?: number;
  purchaseLabel?: string;
}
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

function stockFor(
  p: PantryItem | undefined,
  unit: Unit,
  measures: Measures,
  ingredient: Ingredient,
) {
  if (!p)
    return {
      available: 0,
      known: false,
      state: "unknown" as const,
      incompatible: false,
    };
  if (p.mode === "availability")
    return {
      available: 0,
      known: p.availability === "unavailable",
      state: p.availability,
      incompatible: false,
    };
  const amounts: number[] = [];
  let known = true,
    incompatible = false;
  for (const q of p.quantities) {
    if (q.amount === 0) continue;
    if (q.amount === null) {
      known = false;
      continue;
    }
    const c = calculationQuantity(q, measures, true, ingredient);
    if ("error" in c || c.unit !== unit) {
      known = false;
      incompatible = true;
    } else amounts.push(c.amount);
  }
  const available = quantityTotal(amounts);
  if (!Number.isFinite(available) || available > 1e12)
    return {
      available: 0,
      known: false,
      state: "measured" as const,
      incompatible: true,
    };
  return {
    available,
    known,
    state: "measured" as const,
    incompatible,
  };
}
export function shopping(
  k: ShoppingKitchen,
  subtractPantry = k.preferences.subtractPantry,
  previewDraft = true,
) {
  const rows = new Map<string, ShoppingRow>(),
    requirements = new Map<string, number[]>(),
    multipleUnits = new Set<string>(),
    seenIngredients = new Set<string>(),
    issues: CalculationIssue[] = [],
    taste = new Set<string>();
  const selected = new Map(k.selection.map((s) => [s.recipeId, s]));
  for (const s of selected.values()) {
    if (!s.includedInShopping) continue;
    const r = k.recipes.find((r) => r.id === s.recipeId),
      scale = resolveSession(
        r,
        s,
        k.preferences.measures,
        k.ingredients,
        previewDraft,
      );
    if ("error" in scale || !r) {
      issues.push({
        code: "error" in scale ? scale.error : "incomplete-recipe",
        recipeId: s.recipeId,
      });
      continue;
    }
    for (const l of r.ingredients) {
      const i = k.ingredients.find((i) => i.id === l.ingredientId);
      if (!i) {
        issues.push({ code: "missing-ingredient", recipeId: r.id });
        continue;
      }
      if (l.kind === "taste") {
        taste.add(i.id);
        continue;
      }
      const quantity: Quantity = {
        amount: l.amount === null ? null : l.amount * scale.factor,
        unit: l.unit,
      };
      const c = calculationQuantity(quantity, k.preferences.measures, false, i);
      if (quantity.unit !== i.defaultUnit) {
        const equivalent = conversionTo(
          quantity,
          i.defaultUnit,
          i,
          k.preferences.measures,
        );
        if ("error" in equivalent && equivalent.error === "missing-definition")
          issues.push({
            code: "missing-definition",
            ingredientId: i.id,
            recipeId: r.id,
            unit: quantity.unit,
            quantity,
          });
      }
      if ("error" in c) {
        issues.push({
          code: c.error,
          ingredientId: i.id,
          recipeId: r.id,
          unit: l.unit,
          quantity,
        });
        continue;
      }
      const key = `${i.id}:${c.unit}`;
      const row = rows.get(key) || {
        key,
        ingredient: i,
        unit: c.unit,
        required: 0,
        available: 0,
        shortage: 0,
        stockKnown: false,
        stockState: "unknown",
        sources: [],
      };
      if (!requirements.has(key)) {
        requirements.set(key, []);
        if (seenIngredients.has(i.id)) multipleUnits.add(i.id);
        seenIngredients.add(i.id);
      }
      requirements.get(key)!.push(c.amount);
      row.sources.push(quantity);
      rows.set(key, row);
    }
  }
  for (const row of rows.values()) {
    row.required = quantityTotal(requirements.get(row.key)!);
    if (!Number.isFinite(row.required) || row.required > 1e12) {
      issues.push({ code: "too-large", ingredientId: row.ingredient.id });
      row.shortage = NaN;
      continue;
    }
    if (multipleUnits.has(row.ingredient.id))
      issues.push({
        code: "incompatible-requirements",
        ingredientId: row.ingredient.id,
        quantities: row.sources,
      });
    if (subtractPantry) {
      const stock = stockFor(
        k.pantry.find((p) => p.ingredientId === row.ingredient.id),
        row.unit,
        k.preferences.measures,
        row.ingredient,
      );
      row.available = stock.available;
      row.stockKnown =
        stock.known || quantityDifference(row.required, stock.available) <= 0;
      row.stockState = stock.state;
      if (stock.incompatible)
        issues.push({
          code: "incompatible-stock",
          ingredientId: row.ingredient.id,
          unit: row.unit,
          quantities: row.sources,
        });
    } else {
      row.stockKnown = true;
      row.stockState = "not-subtracted";
    }
    row.shortage = Math.max(0, quantityDifference(row.required, row.available));
    const purchase = preferredPurchase(row.ingredient, k.preferences.measures);
    if (
      !("error" in purchase.converted) &&
      purchase.converted.unit === row.unit
    ) {
      const size = purchase.converted.amount;
      const whole = Math.floor(row.shortage / size);
      if (!Number.isFinite(whole)) continue;
      // Compare against total coverage, including stock, to avoid magnifying
      // a subtraction error when only a small part of the need is missing.
      const gap = quantityDifference(
        row.required,
        row.available + whole * size,
      );
      row.purchaseCount = whole + (gap > 0 ? 1 : 0);
      row.remaining = Math.max(
        0,
        quantityDifference(
          row.available + row.purchaseCount * size,
          row.required,
        ),
      );
      row.purchaseLabel = "emballage habituel";
    }
  }
  return {
    rows: [...rows.values()].sort((a, b) =>
      label(a.ingredient).localeCompare(label(b.ingredient), "fr-CA"),
    ),
    issues: [...new Map(issues.map((i) => [JSON.stringify(i), i])).values()],
    taste: [...taste].map((id) => k.ingredients.find((i) => i.id === id)!),
  };
}
