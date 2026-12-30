import { z } from "zod";
import {
  ingredientSchema,
  preferencesSchema,
  version,
  type Ingredient,
  type Preferences,
} from "../app/schema";
import type { Store } from "./database";
import { reconcileGroceryProgress } from "./grocery";

type PreferenceState = { version: number; preferences: Preferences };
const ingredientChanges = z.strictObject({
  version,
  changes: ingredientSchema.omit({ id: true }).partial(),
});

export function listIngredients(store: Store) {
  return store.call<Ingredient[]>("list_ingredients");
}

export function resolvePastedIngredients(store: Store, payload: unknown) {
  return store.call<Ingredient[]>("resolve_pasted_ingredients", {
    p_fields: z.array(ingredientSchema).min(1).max(500).parse(payload),
  });
}

export function saveIngredient(store: Store, payload: unknown, id?: string) {
  const update = id ? ingredientChanges.parse(payload) : null;
  return store.call<Ingredient>("write_ingredient", {
    p_id: id ?? null,
    p_version: update?.version ?? null,
    p_fields: update ? update.changes : ingredientSchema.parse(payload),
  });
}

export function getPreferences(store: Store) {
  return store.call<PreferenceState>("get_preferences");
}

export async function putPreferences(store: Store, payload: unknown) {
  const { version: expected, preferences } = z
    .strictObject({ version, preferences: preferencesSchema })
    .parse(payload);
  const settings = await store.call<PreferenceState>("put_preferences", {
    p_version: expected,
    p_settings: preferences,
  });
  await reconcileGroceryProgress(store);
  return settings;
}
