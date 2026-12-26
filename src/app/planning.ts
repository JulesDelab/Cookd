import { z } from "zod";
import { pantryQuantity, scalingForm } from "../domain/schema";
import { units, type CookingSession, type Unit } from "../domain/model";
import type { apiClient } from "./client";
import type { CookingRecipe } from "../domain/sessions";
import {
  shopping,
  type ShoppingKitchen,
  type ShoppingRow,
} from "../domain/shopping";
import {
  editorIngredient,
  ingredientId,
  version,
  type Ingredient,
  type Preferences,
} from "./schema";

const unit = z.enum(units);
const pantryStock = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("measured"),
    quantities: z.array(pantryQuantity).min(1).max(500),
  }),
  z.strictObject({
    mode: z.literal("availability"),
    availability: z.enum(["available", "low", "unavailable", "unknown"]),
  }),
]);
export const pantryWrite = z.strictObject({
  version: version.nullable(),
  stock: pantryStock,
});
export type StoredPantryItem = z.infer<typeof pantryStock> & {
  ingredientId: string;
  version: number;
};

const sessionFields = z.strictObject({
  includedInShopping: z.boolean(),
  scaling: z.discriminatedUnion("method", [
    z.strictObject({
      method: z.literal("portions"),
      portions: z.number().positive().max(1e9),
    }),
    z.strictObject({
      method: z.literal("ingredient"),
      ingredientId,
      target: z.strictObject({ amount: z.number().positive().max(1e12), unit }),
    }),
  ]),
  inputDraft: scalingForm
    .extend({ ingredientId: z.union([ingredientId, z.literal("")]) })
    .nullable(),
});
export const sessionWrite = sessionFields.extend({
  version: version.nullable(),
});
export type StoredSession = z.infer<typeof sessionFields> & {
  recipeId: string;
  version: number;
};

export function saveCookingSession(
  request: ReturnType<typeof apiClient>,
  { recipeId, scaling, inputDraft, includedInShopping }: CookingSession,
  version: number | null,
) {
  return request<StoredSession>(`shopping/${recipeId}`, "PUT", {
    version,
    scaling,
    inputDraft,
    includedInShopping,
  });
}

const shoppingCheckResult = z.strictObject({
  required: z.number().nonnegative().max(1e12),
  shortage: z.number().nonnegative().max(1e12),
  stockKnown: z.boolean(),
  purchaseCount: z.number().nonnegative().nullable(),
});
type ShoppingCheckResult = z.infer<typeof shoppingCheckResult>;
export function checkResult(row: ShoppingRow): ShoppingCheckResult {
  return {
    required: row.required,
    shortage: row.shortage,
    stockKnown: row.stockKnown,
    purchaseCount: row.purchaseCount ?? null,
  };
}

export const shoppingCheckWrite = z.strictObject({
  ingredientId,
  unit,
  result: shoppingCheckResult.nullable(),
});
type ShoppingCheck = {
  ingredientId: string;
  unit: Unit;
  result: ShoppingCheckResult;
};
export type PreferenceState = { version: number; preferences: Preferences };
export type ShoppingSnapshot = {
  sessions: StoredSession[];
  recipes: CookingRecipe[];
  checks: ShoppingCheck[];
  pantry: StoredPantryItem[];
  ingredients: Ingredient[];
  settings: PreferenceState;
};

export function shoppingPlan(snapshot: ShoppingSnapshot) {
  const kitchen: ShoppingKitchen = {
    recipes: snapshot.recipes,
    selection: snapshot.sessions,
    pantry: snapshot.pantry,
    ingredients: snapshot.ingredients.map(editorIngredient),
    preferences: snapshot.settings.preferences,
    checked: [],
  };
  const list = shopping(kitchen, kitchen.preferences.subtractPantry, false);
  const checks = new Map(
    snapshot.checks.map((check) => [
      `${check.ingredientId}:${check.unit}`,
      check.result,
    ]),
  );
  kitchen.checked = list.rows
    .filter((row) => {
      const checked = checks.get(row.key);
      return (
        checked &&
        row.required === checked.required &&
        row.shortage === checked.shortage &&
        row.stockKnown === checked.stockKnown &&
        (row.purchaseCount ?? null) === checked.purchaseCount
      );
    })
    .map((row) => row.key);
  return { kitchen, list };
}
