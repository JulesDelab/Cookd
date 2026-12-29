import { z } from "zod";
import { units } from "../domain/model";
import { ingredientId, revision } from "./schema";

export const groceryItemId = z.uuid();
export const groceryLabelLimit = 250;
export const groceryDescriptionLimit = 2000;

const itemFields = z.strictObject({
  ingredientId: ingredientId.nullable(),
  label: z.string().trim().min(1).max(groceryLabelLimit),
  amount: z.number().positive().max(1e12).nullable(),
  unit: z.enum(units),
  description: z.string().trim().max(groceryDescriptionLimit).nullable(),
});

export const groceryVersion = z.strictObject({ version: revision });
export const groceryItemWrite = groceryVersion.extend({ item: itemFields });

export type GroceryItem = z.input<typeof itemFields> & { id: string };
export type GroceryList = { version: number; items: GroceryItem[] };
