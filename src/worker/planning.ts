import { z } from "zod";
import {
  pantryWrite,
  sessionWrite,
  shoppingCheckWrite,
  type ShoppingSnapshot,
  type StoredPantryItem,
  type StoredSession,
} from "../app/planning";
import { version } from "../app/schema";
import type { Store } from "./database";
import { reconcileGroceryProgress } from "./grocery";

export function getPantry(store: Store) {
  return store.call<StoredPantryItem[]>("get_pantry");
}

export async function putPantry(store: Store, id: string, payload: unknown) {
  const { version, stock } = pantryWrite.parse(payload);
  const item = await store.call<StoredPantryItem>("put_pantry", {
    p_id: id,
    p_version: version,
    p_stock: stock,
  });
  await reconcileGroceryProgress(store);
  return item;
}

export async function deletePantry(store: Store, id: string, payload: unknown) {
  const expected = z.strictObject({ version }).parse(payload);
  const result = await store.call<{ deleted: true }>("delete_pantry", {
    p_id: id,
    p_version: expected.version,
  });
  await reconcileGroceryProgress(store);
  return result;
}

export function getShopping(store: Store) {
  return store.call<ShoppingSnapshot>("get_shopping");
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

export function putShoppingCheck(store: Store, payload: unknown) {
  const { ingredientId, unit, result } = shoppingCheckWrite.parse(payload);
  return store.call<{ checked: boolean }>("set_shopping_check", {
    p_id: ingredientId,
    p_unit: unit,
    p_result: result,
  });
}
