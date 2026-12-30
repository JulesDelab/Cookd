import {
  groceryLineKey,
  type GroceryList,
  type GroceryShoppingLine,
} from "../app/grocery";
import type { PreferenceState, StoredPantryItem } from "../app/planning";
import type { Ingredient as StoredIngredient } from "../app/schema";
import type { Ingredient, Quantity, Unit } from "../domain/model";
import { quantityDifference, quantityTotal } from "../domain/shopping";
import {
  conversionFactor,
  conversionTo,
  quantityGroupUnit,
} from "../domain/units";

type Purchase = {
  identity: string[];
  unit: Unit | null;
  amount: number | null;
};

type Requirement = Purchase & {
  key: string;
  label: string;
  ingredientId: string | null;
  toTaste?: boolean;
};

type Source = Requirement & { factor: number };
type ShoppingGroup = {
  key: string;
  identity: string[];
  unit: Unit | null;
  ingredient?: Ingredient;
  sources: Source[];
};

export type GrocerySnapshot = Pick<
  GroceryList,
  "version" | "items" | "note" | "state"
> & {
  checks: Record<string, Purchase>;
  settings: PreferenceState;
  pantry: StoredPantryItem[];
  ingredients: StoredIngredient[];
};

function requirements(items: GrocerySnapshot["items"]): Requirement[] {
  return items.flatMap<Requirement>((item) =>
    "recipeId" in item
      ? item.recipe.ingredients.map((line) => ({
          key: groceryLineKey(item.id, line.id),
          label: line.name,
          ingredientId: line.ingredientId,
          identity: [item.recipeId, line.ingredientId, line.kind],
          amount: line.amount === null ? null : line.amount * item.scale,
          unit: line.unit,
          toTaste: line.kind === "taste",
        }))
      : [
          {
            key: item.id,
            label: item.label,
            ingredientId: item.ingredientId,
            identity: [item.ingredientId ?? "", item.label],
            amount: item.amount,
            unit: item.unit,
          },
        ],
  );
}

export function groceryPurchases(
  { items, pantry, ingredients, settings }: GrocerySnapshot,
  subtractPantry = settings.preferences.subtractPantry,
) {
  const definitions = new Map<string, Ingredient>(
    ingredients.map((ingredient) => [ingredient.id, ingredient]),
  );
  const { measures } = settings.preferences;
  const groups = new Map<string, ShoppingGroup>();
  for (const source of requirements(items)) {
    const ingredient = source.ingredientId
      ? definitions.get(source.ingredientId)
      : undefined;
    let { key, identity, unit } = source;
    let factor = 1;
    if (ingredient && source.amount !== null && unit !== null) {
      const target = quantityGroupUnit(unit, ingredient, measures);
      const conversion = conversionFactor(unit, target, ingredient, measures)!;
      if (
        Number.isFinite(source.amount * conversion) &&
        source.amount * conversion > 0
      ) {
        unit = target;
        factor = conversion;
      }
      key = `${ingredient.id}:${unit}`;
      identity = [ingredient.id];
    } else if (source.toTaste && source.ingredientId) {
      key = `${source.ingredientId}:taste`;
      identity = [source.ingredientId, "taste"];
    }
    const group = groups.get(key) ?? {
      key,
      identity,
      unit,
      ingredient,
      sources: [],
    };
    group.sources.push({ ...source, factor });
    groups.set(key, group);
  }

  const stock = new Map<string, Quantity[]>();
  if (subtractPantry) {
    for (const item of pantry) {
      if (item.mode !== "measured") continue;
      stock.set(
        item.ingredientId,
        item.quantities
          .filter(({ amount }) => amount !== null && amount > 0)
          .map((quantity) => ({ ...quantity })),
      );
    }
  }

  const lines: GroceryShoppingLine[] = [];
  const purchases = new Map<string, Purchase>();
  const firstUnit = new Map<string, Unit>();
  for (const {
    key,
    identity,
    unit: canonical,
    ingredient,
    sources,
  } of groups.values()) {
    const first = sources[0];
    const sameUnit = sources.every(({ unit }) => unit === first.unit);
    const unit = sameUnit ? first.unit : canonical;
    const amount =
      first.amount === null
        ? null
        : quantityTotal(
            sources.map(
              (source) => source.amount! * (sameUnit ? 1 : source.factor),
            ),
          );
    let toBuy = amount;
    let conversionTarget: Unit | undefined;
    if (ingredient && toBuy !== null && unit !== null) {
      const previous = firstUnit.get(ingredient.id);
      if (previous === undefined) firstUnit.set(ingredient.id, unit);
      else if (conversionFactor(unit, previous, ingredient, measures) === null)
        conversionTarget = previous;

      for (const lot of stock.get(ingredient.id) ?? []) {
        if (toBuy === 0) break;
        if (!lot.amount) continue;
        const converted = conversionTo(lot, unit, ingredient, measures);
        if ("error" in converted || !converted.amount) continue;
        const shortage = quantityDifference(toBuy, converted.amount);
        // Keep each lot's unused remainder in its own unit.
        lot.amount =
          shortage < 0 ? (-shortage / converted.amount) * lot.amount : 0;
        toBuy = Math.max(0, shortage);
      }
    }

    lines.push({
      key,
      label: ingredient && amount !== null ? ingredient.name : first.label,
      ingredientId: first.ingredientId,
      amount,
      unit,
      toBuy,
      ...(first.toTaste ? { toTaste: true } : {}),
      ...(conversionTarget ? { conversionTarget } : {}),
    });
    purchases.set(key, {
      identity,
      amount: toBuy === null ? null : toBuy * (sameUnit ? first.factor : 1),
      unit: toBuy ? canonical : null,
    });
  }
  return { lines, purchases, groups };
}

function sameIdentity(a: Purchase, b: Purchase) {
  return (
    a.identity.length === b.identity.length &&
    a.identity.every((part, index) => part === b.identity[index])
  );
}

function sameAmount(a: number | null, b: number | null) {
  return (
    a === b || (a !== null && b !== null && quantityDifference(a, b) === 0)
  );
}

function matchesLegacy(
  sources: Source[],
  amount: number | null,
  checks: GrocerySnapshot["checks"],
) {
  const values = [];
  for (const source of sources) {
    const saved = checks[source.key];
    if (
      !saved ||
      !sameIdentity(source, saved) ||
      (saved.amount !== null && saved.amount > 0 && saved.unit !== source.unit)
    )
      return false;
    values.push(saved.amount === null ? null : saved.amount * source.factor);
  }
  return amount === null
    ? values.every((value) => value === null)
    : values.every((value) => value !== null) &&
        sameAmount(amount, quantityTotal(values as number[]));
}

export function matchingGroceryChecks(
  checks: GrocerySnapshot["checks"],
  { groups, purchases }: ReturnType<typeof groceryPurchases>,
) {
  const keep: string[] = [];
  const matched: GrocerySnapshot["checks"] = {};
  for (const [key, current] of purchases) {
    const saved = checks[key];
    if (
      saved &&
      current.unit === saved.unit &&
      sameIdentity(current, saved) &&
      sameAmount(current.amount, saved.amount)
    ) {
      keep.push(key);
      matched[key] = current;
    } else if (!saved) {
      // Older versions checked each source separately. A merged line is checked
      // only if all its sources were checked for the same total purchase amount.
      const { sources } = groups.get(key)!;
      if (matchesLegacy(sources, current.amount, checks)) {
        keep.push(...sources.map((source) => source.key));
        matched[key] = current;
      }
    }
  }
  return { keep, matched };
}
