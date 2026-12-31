import {
  groceryFinishWrite,
  groceryItemWrite,
  groceryNoteWrite,
  groceryOrderWrite,
  groceryPasteWrite,
  groceryStateWrite,
  groceryVersion,
  type GroceryList,
  type GroceryPurchaseInputs,
} from "../app/grocery";
import type { Store } from "./database";
import type { Ingredient } from "../app/schema";

type GrocerySnapshot = Pick<
  GroceryList,
  "version" | "shoppingRunId" | "note" | "state"
> &
  GroceryPurchaseInputs;

function groceryView(snapshot: GrocerySnapshot): GroceryList {
  const {
    version,
    shoppingRunId,
    items,
    note,
    state,
    settings,
    ingredients,
    pantry,
  } = snapshot;
  return {
    version,
    shoppingRunId,
    items,
    note,
    state,
    ...(state === "READY"
      ? { shopping: { settings, ingredients, pantry } }
      : {}),
  };
}

export function finishGroceryShopping(store: Store, payload: unknown) {
  const { version, shoppingRunId } = groceryFinishWrite.parse(payload);
  return writeList(store, "finish_grocery_shopping", {
    p_version: version,
    p_shopping_run_id: shoppingRunId,
  });
}

async function writeList(
  store: Store,
  operation: string,
  parameters: Record<string, unknown>,
) {
  return groceryView(await store.call<GrocerySnapshot>(operation, parameters));
}

export async function getGroceryList(store: Store) {
  return groceryView(await store.call<GrocerySnapshot>("get_grocery_list"));
}

export function saveGroceryNote(store: Store, payload: unknown) {
  const { version, note } = groceryNoteWrite.parse(payload);
  return writeList(store, "set_grocery_note", {
    p_version: version,
    p_note: note,
  });
}

export function saveGroceryOrder(store: Store, payload: unknown) {
  const { version, itemIds } = groceryOrderWrite.parse(payload);
  return writeList(store, "set_grocery_order", {
    p_version: version,
    p_item_ids: itemIds,
  });
}

export async function saveGroceryItem(
  store: Store,
  id: string,
  payload: unknown,
) {
  const { version, item, conversion } = groceryItemWrite.parse(payload);
  if (conversion) {
    const result = await store.call<{
      list: GrocerySnapshot;
      ingredient: Ingredient;
    }>("save_grocery_quantity", {
      p_version: version,
      p_id: id,
      p_item: item,
      p_ingredient_id: conversion.id,
      p_ingredient_version: conversion.version,
      p_rates: conversion.conversionRates,
    });
    return { ...groceryView(result.list), savedIngredient: result.ingredient };
  }
  return writeList(store, "change_grocery_item", {
    p_version: version,
    p_id: id,
    p_item: item,
  });
}

export function pasteGroceryItems(store: Store, payload: unknown) {
  const { version, items } = groceryPasteWrite.parse(payload);
  return writeList(store, "paste_grocery_items", {
    p_version: version,
    p_items: items,
  });
}

export function saveGroceryState(store: Store, payload: unknown) {
  const { version, state } = groceryStateWrite.parse(payload);
  return writeList(store, "set_grocery_state", {
    p_version: version,
    p_state: state,
  });
}

export function deleteGroceryItem(store: Store, id: string, payload: unknown) {
  const { version } = groceryVersion.parse(payload);
  return writeList(store, "change_grocery_item", {
    p_version: version,
    p_id: id,
    p_item: null,
  });
}
