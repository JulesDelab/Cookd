import { z } from "zod";
import { pantryQuantity, scalingForm } from "../domain/schema";
import { units, type CookingSession } from "../domain/model";
import type { apiClient } from "./client";
import { ingredientId, version, type Preferences } from "./schema";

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
  { recipeId, scaling, inputDraft }: CookingSession,
  version: number | null,
) {
  return request<StoredSession>(`shopping/${recipeId}`, "PUT", {
    version,
    scaling,
    inputDraft,
  });
}

export type PreferenceState = { version: number; preferences: Preferences };
