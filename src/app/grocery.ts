import { z } from "zod";
import { units, type Unit } from "../domain/model";
import type { PreferenceState, StoredPantryItem } from "./planning";
import {
  conversionWrite,
  ingredientId,
  recipeId,
  revision,
  type Ingredient,
  type StoredRecipe,
} from "./schema";

export const groceryItemId = z.uuid();
export const groceryLabelLimit = 250;
export const groceryNoteLimit = 20_000;
export const grocerySourceLimit = 20_000;
export const groceryPasteLimit = 500;

const articleFields = z.strictObject({
  ingredientId: ingredientId.nullable(),
  label: z.string().trim().min(1).max(groceryLabelLimit),
  amount: z.number().positive().max(1e12).nullable(),
  unit: z.enum(units),
  source: z.string().trim().min(1).max(grocerySourceLimit).optional(),
});
const recipeFields = z.strictObject({
  recipeId,
  scale: z.number().positive().max(1e12),
});
const pasteArticle = articleFields.extend({
  id: groceryItemId,
  recipeMatch: z
    .strictObject({
      title: z.string().trim().min(1).max(groceryLabelLimit),
      source: z.string().trim().min(1).max(grocerySourceLimit),
    })
    .optional(),
});
const itemFields = z.union([articleFields, recipeFields]);
const groceryState = z.enum(["EDIT", "READY"]);

export const groceryVersion = z.strictObject({ version: revision });
export const groceryItemWrite = groceryVersion.extend({
  item: itemFields,
  conversion: conversionWrite.extend({ id: ingredientId }).optional(),
});
export const groceryPasteWrite = groceryVersion.extend({
  items: z.array(pasteArticle).min(1).max(groceryPasteLimit),
});
export const groceryOrderWrite = groceryVersion.extend({
  itemIds: z.array(groceryItemId),
});
export const groceryNoteWrite = groceryVersion.extend({
  note: z.string().trim().max(groceryNoteLimit),
});
export const groceryStateWrite = groceryVersion.extend({ state: groceryState });
export const groceryFinishWrite = groceryVersion.extend({
  shoppingRunId: z.uuid(),
});

export type GroceryArticle = z.input<typeof articleFields> & { id: string };
export type PastedGroceryArticle = z.input<typeof pasteArticle>;
export type GroceryRecipe = z.input<typeof recipeFields> & {
  id: string;
  recipe: Pick<StoredRecipe, "title" | "portions"> & {
    ingredients: (StoredRecipe["ingredients"][number] & { name: string })[];
  };
};
export type GroceryItem = GroceryArticle | GroceryRecipe;
export type GroceryItemInput = z.input<typeof itemFields> & { id: string };
export type GroceryState = z.infer<typeof groceryState>;
export type GroceryShoppingLine = {
  key: string;
  label: string;
  ingredientId: string | null;
  amount: number | null;
  unit: Unit | null;
  toBuy: number | null;
  toTaste?: boolean;
  conversionTarget?: Unit;
};
const groceryPurchase = z.strictObject({
  identity: z.array(z.string()).min(1).max(3),
  amount: z.number().nonnegative().nullable(),
  unit: z.enum(units).nullable(),
});
export const groceryChecks = z.record(z.string(), groceryPurchase);
export type GroceryPurchase = z.infer<typeof groceryPurchase>;
export type GroceryChecks = z.infer<typeof groceryChecks>;

export type GroceryPurchaseInputs = {
  items: GroceryItem[];
  settings: PreferenceState;
  pantry: StoredPantryItem[];
  ingredients: Ingredient[];
};
export type GroceryList = {
  version: number;
  shoppingRunId: string | null;
  items: GroceryItem[];
  note: string;
  state: GroceryState;
  shopping?: Omit<GroceryPurchaseInputs, "items">;
};

export function groceryLineKey(itemId: string, lineId: string | null) {
  return lineId ? `${itemId}:${lineId}` : itemId;
}
