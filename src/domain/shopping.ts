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
  clean,
  type Measures,
  conversionTo,
} from "./units";
import { newSession, resolveSession, type SessionIssue } from "./sessions";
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
  let available = 0,
    known = true,
    incompatible = false;
  for (const q of p.quantities) {
    if (q.amount === 0) continue;
    const c = calculationQuantity(q, measures, true, ingredient);
    if ("error" in c || c.unit !== unit) {
      known = false;
      incompatible = true;
    } else available += c.amount;
  }
  if (!Number.isFinite(available) || available > 1e12)
    return {
      available: 0,
      known: false,
      state: "measured" as const,
      incompatible: true,
    };
  return {
    available: clean(available),
    known,
    state: "measured" as const,
    incompatible,
  };
}
export function shopping(
  k: Kitchen,
  subtractPantry = k.preferences.subtractPantry,
) {
  const rows = new Map<string, ShoppingRow>(),
    issues: CalculationIssue[] = [],
    taste = new Set<string>();
  const selected = new Map(k.selection.map((s) => [s.recipeId, s]));
  for (const s of selected.values()) {
    if (!s.includedInShopping) continue;
    const r = k.recipes.find((r) => r.id === s.recipeId),
      scale = resolveSession(r, s, k.preferences.measures, k.ingredients);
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
      row.required = clean(row.required + c.amount);
      row.sources.push(quantity);
      rows.set(key, row);
    }
  }
  for (const row of rows.values()) {
    if (!Number.isFinite(row.required) || row.required > 1e12) {
      issues.push({ code: "too-large", ingredientId: row.ingredient.id });
      row.shortage = NaN;
      continue;
    }
    if (
      [...rows.values()].filter((r) => r.ingredient.id === row.ingredient.id)
        .length > 1
    )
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
      row.stockKnown = stock.known || stock.available >= row.required;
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
    row.shortage = Math.max(0, clean(row.required - row.available));
    const purchase = preferredPurchase(row.ingredient, k.preferences.measures);
    if (
      !("error" in purchase.converted) &&
      purchase.converted.unit === row.unit
    ) {
      row.purchaseCount = Math.ceil(
        clean(row.shortage / purchase.converted.amount),
      );
      row.remaining = clean(
        clean(
          row.available + clean(row.purchaseCount * purchase.converted.amount),
        ) - row.required,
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
export function leftovers(k: Kitchen, ingredientId: string) {
  return k.recipes
    .filter(
      (r) =>
        r.status === "ready" &&
        r.ingredients.some((l) => l.ingredientId === ingredientId),
    )
    .map((recipe) => {
      const list = shopping(
        { ...k, selection: [newSession(recipe, true)] },
        true,
      );
      const additional = list.rows.filter(
          (r) => r.shortage > 0 || !r.stockKnown,
        ),
        available = list.rows.filter((r) => r.available > 0);
      const usable = list.rows.some(
        (r) => r.ingredient.id === ingredientId && r.available > 0,
      );
      return {
        recipe,
        ...list,
        additional,
        available,
        usable,
        complete:
          !list.issues.length && !additional.length && !list.taste.length,
      };
    })
    .sort(
      (a, b) =>
        Number(b.usable) - Number(a.usable) ||
        a.additional.length - b.additional.length ||
        a.issues.length - b.issues.length ||
        a.recipe.title.localeCompare(b.recipe.title),
    );
}
