import {
  groceryCheckWrite,
  groceryDeductionsWrite,
  groceryItemWrite,
  groceryNoteWrite,
  groceryOrderWrite,
  groceryPasteWrite,
  groceryStateWrite,
  groceryVersion,
  type GroceryList,
} from "../app/grocery";
import { HttpError, missing, type Store } from "./database";
import {
  groceryPurchases,
  matchingGroceryChecks,
  type GrocerySnapshot,
} from "./groceryPurchases";

function groceryView(snapshot: GrocerySnapshot) {
  const { version, items, note, state, settings, ingredients, checks } =
    snapshot;
  const plan = groceryPurchases(snapshot);
  const progress = matchingGroceryChecks(checks, plan);
  const list: GroceryList = {
    version,
    items,
    note,
    state,
    checked: Object.keys(progress.matched).sort(),
    ...(state === "READY"
      ? { shopping: { settings, ingredients, lines: plan.lines } }
      : {}),
  };
  return {
    list,
    progress,
  };
}

function snapshot(store: Store) {
  return store.call<GrocerySnapshot>("get_grocery_list");
}

async function currentForWrite(store: Store, version: number) {
  const current = await snapshot(store);
  if (current.version !== version)
    throw new HttpError(
      409,
      "Une version plus récente existe. Chargez la dernière copie.",
    );
  return current;
}

async function writeList(
  store: Store,
  operation: string,
  parameters: Record<string, unknown>,
) {
  return groceryView(await store.call<GrocerySnapshot>(operation, parameters))
    .list;
}

export async function getGroceryList(store: Store) {
  const current = await snapshot(store);
  const { list, progress } = groceryView(current);
  if (
    list.state !== "READY" ||
    progress.keep.length === Object.keys(current.checks).length
  )
    return list;
  try {
    // A stock or conversion edit can leave old purchase amounts in the saved checks.
    return await writeList(store, "prune_grocery_checks", {
      p_version: list.version,
      p_keep: progress.keep,
    });
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 409) throw error;
    return groceryView(await snapshot(store)).list;
  }
}

export async function reconcileGroceryProgress(store: Store) {
  // The supply write is already committed. If reconciliation fails, the next
  // grocery read or write still compares the checks against current quantities.
  await getGroceryList(store).catch(() => undefined);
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

export function saveGroceryItem(store: Store, id: string, payload: unknown) {
  const { version, item } = groceryItemWrite.parse(payload);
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

export async function saveGroceryState(store: Store, payload: unknown) {
  const { version, state } = groceryStateWrite.parse(payload);
  const current = await currentForWrite(store, version);
  const { progress } = groceryView(current);
  return writeList(store, "set_grocery_state", {
    p_version: version,
    p_state: state,
    p_keep: progress.keep,
  });
}

export async function saveGroceryDeductions(store: Store, payload: unknown) {
  const { version, subtractPantry } = groceryDeductionsWrite.parse(payload);
  const current = await currentForWrite(store, version);
  const previouslyChecked = new Set(groceryView(current).progress.keep);
  const plan = groceryPurchases(current, subtractPantry);
  const keep = matchingGroceryChecks(current.checks, plan).keep.filter((key) =>
    previouslyChecked.has(key),
  );
  return writeList(store, "set_grocery_deductions", {
    p_version: version,
    p_subtract: subtractPantry,
    p_keep: keep,
  });
}

export async function saveGroceryCheck(store: Store, payload: unknown) {
  const { version, key, checked } = groceryCheckWrite.parse(payload);
  const current = await currentForWrite(store, version);
  if (current.state !== "READY")
    throw new HttpError(422, "La liste doit être prête pour les achats.");
  const plan = groceryPurchases(current);
  const purchase = plan.purchases.get(key);
  if (!purchase) throw missing();
  const { matched } = matchingGroceryChecks(current.checks, plan);
  if (checked) matched[key] = purchase;
  else delete matched[key];
  return writeList(store, "replace_grocery_checks", {
    p_version: version,
    p_checks: matched,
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
