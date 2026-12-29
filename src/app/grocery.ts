import { z } from "zod";
import { units } from "../domain/model";
import { ingredientId, revision } from "./schema";

export const groceryItemId = z.uuid();
export const groceryLabelLimit = 250;
export const groceryNoteLimit = 20_000;

const itemFields = z.strictObject({
  ingredientId: ingredientId.nullable(),
  label: z.string().trim().min(1).max(groceryLabelLimit),
  amount: z.number().positive().max(1e12).nullable(),
  unit: z.enum(units),
});

export const groceryVersion = z.strictObject({ version: revision });
export const groceryItemWrite = groceryVersion.extend({ item: itemFields });
export const groceryOrderWrite = groceryVersion.extend({
  itemIds: z.array(groceryItemId),
});
export const groceryNoteWrite = groceryVersion.extend({
  note: z.string().trim().max(groceryNoteLimit),
});

export type GroceryItem = z.input<typeof itemFields> & { id: string };
export type GroceryList = {
  version: number;
  items: GroceryItem[];
  note: string;
};
