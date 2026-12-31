import { z } from "zod";
import {
  pantryWrite,
  sessionWrite,
  type PantryQuantityResult,
  type StoredPantryItem,
  type StoredSession,
} from "../app/planning";
import { version } from "../app/schema";
import type { Store } from "./database";

export function getPantry(store: Store) {
  return store.call<StoredPantryItem[]>("get_pantry");
}

export function putPantry(store: Store, id: string, payload: unknown) {
  const { version, stock, ingredient } = pantryWrite.parse(payload);
  if (ingredient)
    return store.call<PantryQuantityResult>("save_pantry_quantity", {
      p_id: id,
      p_version: version,
      p_stock: stock,
      p_ingredient_version: "create" in ingredient ? null : ingredient.version,
      p_fields:
        "create" in ingredient
          ? ingredient.create
          : { conversionRates: ingredient.conversionRates },
    });
  return store.call<StoredPantryItem>("put_pantry", {
    p_id: id,
    p_version: version,
    p_stock: stock,
  });
}

export function deletePantry(store: Store, id: string, payload: unknown) {
  const expected = z.strictObject({ version }).parse(payload);
  return store.call<{ deleted: true }>("delete_pantry", {
    p_id: id,
    p_version: expected.version,
  });
}

export function getCookingSession(store: Store, id: string) {
  return store.call<StoredSession | null>("get_cooking_session", { p_id: id });
}

export function putCookingSession(store: Store, id: string, payload: unknown) {
  const { version, ...session } = sessionWrite.parse(payload);
  return store.call<StoredSession>("put_cooking_session", {
    p_id: id,
    p_version: version,
    p_session: session,
  });
}
