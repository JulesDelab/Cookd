import {
  groceryItemWrite,
  groceryNoteWrite,
  groceryVersion,
  type GroceryList,
} from "../app/grocery";
import type { Store } from "./database";

export function getGroceryList(store: Store) {
  return store.call<GroceryList>("get_grocery_list");
}

export function saveGroceryNote(store: Store, payload: unknown) {
  const { version, note } = groceryNoteWrite.parse(payload);
  return store.call<GroceryList>("set_grocery_note", {
    p_version: version,
    p_note: note,
  });
}

export function saveGroceryItem(store: Store, id: string, payload: unknown) {
  const { version, item } = groceryItemWrite.parse(payload);
  return store.call<GroceryList>("change_grocery_item", {
    p_version: version,
    p_id: id,
    p_item: item,
  });
}

export function deleteGroceryItem(store: Store, id: string, payload: unknown) {
  const { version } = groceryVersion.parse(payload);
  return store.call<GroceryList>("change_grocery_item", {
    p_version: version,
    p_id: id,
    p_item: null,
  });
}
