import type { Kitchen } from "../domain/model";
import { kitchenSchema } from "../domain/schema";
import { normalizeName } from "../domain/ingredients";
import { shopping } from "../domain/shopping";
import {
  unique,
  validateRecipe,
  validateDraft,
  validateSession,
} from "../domain/validation";

export const collections = [
  "recipes",
  "ingredients",
  "pantry",
  "selection",
] as const;
export const singletons = ["draft", "preferences", "checked"] as const;
export type Collection = (typeof collections)[number];
export type RecordChange<T> = {
  put?: T[];
  remove?: string[];
  order?: string[];
};
export type KitchenChanges = {
  [P in Collection]?: RecordChange<Kitchen[P][number]>;
} & Partial<Pick<Kitchen, (typeof singletons)[number]>>;
export type KitchenUpdate = KitchenChanges | { replace: Kitchen };
export type Update = (
  change: (current: Readonly<Kitchen>) => KitchenUpdate,
) => Promise<void>;

export function recordKey(
  collection: Collection,
  value: Kitchen[Collection][number],
): string {
  if (collection === "pantry")
    return (value as Kitchen["pantry"][number]).ingredientId;
  if (collection === "selection")
    return (value as Kitchen["selection"][number]).recipeId;
  return (value as Kitchen["recipes"][number]).id;
}

/** A batch changes only its declared collections. Unchanged arrays and records retain identity. */
export function applyChanges(
  current: Kitchen,
  changes: KitchenChanges,
): Kitchen {
  const next = { ...current };
  for (const name of singletons) {
    if (Object.hasOwn(changes, name))
      Object.assign(next, { [name]: changes[name] });
  }
  for (const name of collections) {
    const change = changes[name];
    if (!change) continue;
    const put = new Map(
      (change.put || []).map((value) => [recordKey(name, value), value]),
    );
    const removed = new Set(change.remove || []);
    let values = current[name].flatMap((value) => {
      const key = recordKey(name, value);
      if (removed.has(key)) return [];
      const replacement = put.get(key);
      put.delete(key);
      return [replacement || value];
    });
    values.push(...put.values());
    if (change.order) {
      unique(change.order, "ordre des enregistrements");
      const byId = new Map(
        values.map((value) => [recordKey(name, value), value]),
      );
      if (
        change.order.length !== byId.size ||
        change.order.some((id) => !byId.has(id))
      )
        throw new Error("L’ordre des enregistrements est invalide.");
      values = change.order.map((id) => byId.get(id)!);
    }
    Object.assign(next, { [name]: values });
  }
  return next;
}

/** Used only for import merge: full import validation is intentionally allowed here. */
export function changesBetween(
  current: Readonly<Kitchen>,
  next: Kitchen,
): KitchenChanges {
  const changes: KitchenChanges = {};
  for (const name of collections) {
    if (current[name] === next[name]) continue;
    const old = new Map(
      current[name].map((value) => [recordKey(name, value), value]),
    );
    const ids = new Set(next[name].map((value) => recordKey(name, value)));
    const put = next[name].filter(
      (value) =>
        JSON.stringify(old.get(recordKey(name, value))) !==
        JSON.stringify(value),
    );
    const remove = [...old.keys()].filter((id) => !ids.has(id));
    const order = next[name].map((value) => recordKey(name, value));
    const reordered =
      order.length !== old.size ||
      order.some((id, index) => id !== recordKey(name, current[name][index]));
    if (put.length || remove.length || reordered)
      Object.assign(changes, {
        [name]: { put, remove, ...(reordered ? { order } : {}) },
      });
  }
  for (const name of singletons)
    if (JSON.stringify(current[name]) !== JSON.stringify(next[name]))
      Object.assign(changes, { [name]: next[name] });
  return changes;
}

type RecordMaps = { [P in Collection]: Map<string, Kitchen[P][number]> };
// Checkmarks describe the shopping result. Compare both snapshots so that
// unrelated edits, including edits to excluded recipes, leave progress alone.
function unchangedChecks(current: Kitchen, next: Kitchen) {
  const before = new Map(shopping(current).rows.map((row) => [row.key, row]));
  const after = new Map(shopping(next).rows.map((row) => [row.key, row]));
  return current.checked.filter((key) => {
    const old = before.get(key),
      row = after.get(key);
    return (
      old &&
      row &&
      old.required === row.required &&
      old.shortage === row.shortage &&
      old.stockKnown === row.stockKnown &&
      old.purchaseCount === row.purchaseCount
    );
  });
}

/** Indexes are built on load, then changed incrementally only after durable commits. */
export class KitchenIndex {
  readonly records: RecordMaps;
  private recipeReferences = new Map<string, Set<string>>();
  private sessionReferences = new Map<string, Set<string>>();
  constructor(kitchen: Kitchen) {
    this.records = Object.fromEntries(
      collections.map((name) => [
        name,
        new Map(kitchen[name].map((value) => [recordKey(name, value), value])),
      ]),
    ) as RecordMaps;
    for (const recipe of kitchen.recipes)
      this.references("recipes", recipe, true);
    for (const session of kitchen.selection)
      this.references("selection", session, true);
  }
  private references(
    name: "recipes" | "selection",
    value: Kitchen["recipes" | "selection"][number],
    add: boolean,
  ) {
    const ids =
      name === "recipes"
        ? (value as Kitchen["recipes"][number]).ingredients.map(
            (line) => line.ingredientId,
          )
        : [
            (value as Kitchen["selection"][number]).scaling.method ===
            "ingredient"
              ? (
                  (value as Kitchen["selection"][number]).scaling as {
                    ingredientId: string;
                  }
                ).ingredientId
              : null,
            (value as Kitchen["selection"][number]).inputDraft?.ingredientId,
          ];
    const target =
      name === "recipes" ? this.recipeReferences : this.sessionReferences;
    const key = recordKey(name, value);
    for (const id of new Set(ids)) {
      if (!id) continue;
      if (add) {
        if (!target.has(id)) target.set(id, new Set());
        target.get(id)!.add(key);
      } else {
        target.get(id)?.delete(key);
        if (!target.get(id)?.size) target.delete(id);
      }
    }
  }
  prepare(current: Kitchen, input: KitchenChanges) {
    const changes: KitchenChanges = {};
    for (const name of singletons) {
      if (Object.hasOwn(input, name))
        Object.assign(changes, {
          [name]: parseRecord(kitchenSchema.shape[name], input[name]),
        });
    }
    for (const name of collections) {
      const batch = input[name];
      if (!batch) continue;
      const put = (batch.put || []).map((value) =>
        parseRecord(kitchenSchema.shape[name].element, value),
      ) as Kitchen[Collection][number][];
      const remove = batch.remove || [];
      unique(
        put.map((value) => recordKey(name, value)),
        "enregistrements modifiés",
      );
      unique(remove, "enregistrements supprimés");
      for (const id of remove)
        if (!id || id.length > 100) throw new Error("Identifiant invalide.");
      Object.assign(changes, { [name]: { ...batch, put, remove } });
    }
    const next = applyChanges(current, changes);
    for (const name of collections)
      if (changes[name] && next[name].length > 10000)
        throw new Error("Trop d’enregistrements.");
    if (changes.checked) unique(changes.checked, "articles cochés");
    const overrides = Object.fromEntries(
      collections.map((name) => [
        name,
        new Map(
          (changes[name]?.put || []).map((value) => [
            recordKey(name, value),
            value,
          ]),
        ),
      ]),
    ) as RecordMaps;
    const removed = Object.fromEntries(
      collections.map((name) => [name, new Set(changes[name]?.remove || [])]),
    ) as Record<Collection, Set<string>>;
    const get = <P extends Collection>(
      name: P,
      id: string,
    ): Kitchen[P][number] | undefined =>
      overrides[name].get(id) ||
      (removed[name].has(id) ? undefined : this.records[name].get(id));
    const ingredient = (id: string) => get("ingredients", id);
    const recipeIds = new Set(
      (changes.recipes?.put || []).map((value) => value.id),
    );
    const sessionIds = new Set(
      (changes.selection?.put || []).map((value) => value.recipeId),
    );
    for (const value of changes.ingredients?.put || [])
      if (!normalizeName(value.name))
        throw new Error("Les noms d’ingrédients ne peuvent pas être vides.");
    for (const id of removed.ingredients) {
      for (const recipeId of this.recipeReferences.get(id) || [])
        recipeIds.add(recipeId);
      for (const recipeId of this.sessionReferences.get(id) || [])
        sessionIds.add(recipeId);
      if (get("pantry", id) && !ingredient(id))
        throw new Error("Un ingrédient du garde-manger est introuvable.");
    }
    for (const id of [...recipeIds, ...removed.recipes])
      if (get("selection", id)) sessionIds.add(id);
    for (const id of recipeIds) {
      const value = get("recipes", id);
      if (value) validateRecipe(value, ingredient);
    }
    if (Object.hasOwn(changes, "draft") || removed.ingredients.size)
      if (next.draft) validateDraft(next.draft, ingredient);
    for (const value of changes.pantry?.put || [])
      if (!ingredient(value.ingredientId))
        throw new Error("Un ingrédient du garde-manger est introuvable.");
    for (const id of sessionIds) {
      const value = get("selection", id);
      if (value)
        validateSession(value, (key) => get("recipes", key), ingredient);
    }
    if (
      current.checked.length &&
      !changes.checked &&
      (changes.recipes ||
        changes.selection ||
        changes.pantry ||
        changes.ingredients ||
        changes.preferences)
    ) {
      const checked = unchangedChecks(current, next);
      if (checked.length !== current.checked.length) {
        changes.checked = checked;
        next.checked = checked;
      }
    }
    return { next, changes };
  }
  accept(changes: KitchenChanges) {
    for (const name of collections) {
      const batch = changes[name];
      if (!batch) continue;
      for (const id of new Set([
        ...(batch.remove || []),
        ...(batch.put || []).map((value) => recordKey(name, value)),
      ])) {
        const previous = this.records[name].get(id);
        if (previous && (name === "recipes" || name === "selection"))
          this.references(
            name,
            previous as Kitchen["recipes" | "selection"][number],
            false,
          );
        this.records[name].delete(id);
      }
      for (const value of batch.put || []) {
        (this.records[name] as Map<string, typeof value>).set(
          recordKey(name, value),
          value,
        );
        if (name === "recipes" || name === "selection")
          this.references(
            name,
            value as Kitchen["recipes" | "selection"][number],
            true,
          );
      }
    }
  }
}

function parseRecord(
  schema: { safeParse(value: unknown): { success: boolean; data?: unknown } },
  value: unknown,
) {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new Error(
      "Les données de la cuisine sont invalides : vérifiez les valeurs saisies.",
    );
  return result.data;
}
