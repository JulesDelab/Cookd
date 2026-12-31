import {
  groceryLineKey,
  type GroceryChecks,
  type GroceryPurchase,
  type GroceryPurchaseInputs,
  type GroceryShoppingLine,
} from "./grocery";
import type { Ingredient, Quantity, Unit } from "../domain/model";
import {
  conversionFactor,
  conversionTo,
  quantityDifference,
  quantityGroupUnit,
  quantityTotal,
} from "../domain/units";

type Requirement = GroceryPurchase & {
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

function requirements(items: GroceryPurchaseInputs["items"]): Requirement[] {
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
  { items, pantry, ingredients, settings }: GroceryPurchaseInputs,
  subtractPantry = settings.preferences.subtractPantry,
) {
  const definitions = new Map<string, Ingredient>(
    ingredients.map((ingredient) => [ingredient.id, ingredient]),
  );
  const { measures } = settings.preferences;
  const groups = new Map<string, ShoppingGroup>();
  const measuredIngredients = new Set<string>();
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
      measuredIngredients.add(ingredient.id);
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
      if (item.mode !== "measured" || item.inStock === false) continue;
      stock.set(
        item.ingredientId,
        item.quantities
          .filter(({ amount }) => amount !== null && amount > 0)
          .map((quantity) => ({ ...quantity })),
      );
    }
  }

  const lines: GroceryShoppingLine[] = [];
  const purchases = new Map<string, GroceryPurchase>();
  const firstUnit = new Map<string, Unit>();
  for (const {
    key,
    identity,
    unit: canonical,
    ingredient,
    sources,
  } of groups.values()) {
    const first = sources[0];
    if (
      first.toTaste &&
      first.ingredientId &&
      measuredIngredients.has(first.ingredientId)
    )
      continue;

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
    let toTaste = first.toTaste;
    let conversionTarget: Unit | undefined;
    if (ingredient && toBuy !== null && unit !== null) {
      const previous = firstUnit.get(ingredient.id);
      if (previous === undefined) {
        firstUnit.set(ingredient.id, unit);
        toTaste = groups.has(`${ingredient.id}:taste`);
      } else if (
        conversionFactor(unit, previous, ingredient, measures) === null
      )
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
      ...(toTaste ? { toTaste: true } : {}),
      ...(conversionTarget ? { conversionTarget } : {}),
    });
    purchases.set(key, {
      identity,
      amount: toBuy === null ? null : toBuy * (sameUnit ? first.factor : 1),
      unit: toBuy ? canonical : null,
    });
  }
  return { lines, purchases };
}

function sameIdentity(a: GroceryPurchase, b: GroceryPurchase) {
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

function sameGroceryPurchase(current: GroceryPurchase, saved: GroceryPurchase) {
  return (
    current.unit === saved.unit &&
    sameIdentity(current, saved) &&
    sameAmount(current.amount, saved.amount)
  );
}

export function retainGroceryChecks(
  checks: GroceryChecks,
  purchases: ReadonlyMap<string, GroceryPurchase>,
): GroceryChecks {
  return Object.fromEntries(
    Object.entries(checks).filter(([key, saved]) => {
      const purchase = purchases.get(key);
      return purchase && sameGroceryPurchase(purchase, saved);
    }),
  );
}
