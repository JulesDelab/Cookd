import { z } from "zod";
import {
  draftWrite,
  parseSavedForm,
  recipeId,
  recipeQueryLimit,
  revision,
  version,
  type DraftSummary,
  type DraftState,
  type RecipeFavouriteResult,
  type RecipeSummary,
  type StoredRecipe,
} from "../app/schema";
import { HttpError, type Store } from "./database";

export async function listRecipes(store: Store, search: URLSearchParams) {
  const limit = z.coerce
    .number()
    .int()
    .min(1)
    .max(50)
    .parse(search.get("limit") ?? 6);
  const cursor = search.get("cursor");
  const query = z
    .string()
    .max(recipeQueryLimit)
    .parse(search.get("q") ?? "");
  const favourites = z
    .enum(["false", "true"])
    .parse(search.get("favourites") ?? "false");
  const bound = cursor ? decodeCursor(cursor) : null;
  const results = await store.call<RecipeSummary[]>("list_recipes_by_title", {
    p_limit: limit + 1,
    p_after_title: bound?.[0] ?? null,
    p_id: bound?.[1] ?? null,
    p_query: query,
    p_favourites: favourites === "true",
  });
  const items = results.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      results.length > limit && last
        ? btoa(
            String.fromCharCode(
              ...new TextEncoder().encode(
                JSON.stringify([last.title, last.id]),
              ),
            ),
          )
        : null,
  };
}

function decodeCursor(cursor: string) {
  try {
    if (cursor.length > 4096) throw new Error();
    const value: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        Uint8Array.from(atob(cursor), (character) => character.charCodeAt(0)),
      ),
    );
    return z.tuple([z.string().min(1).max(250), recipeId]).parse(value);
  } catch {
    throw new HttpError(400, "Le curseur de pagination est invalide.");
  }
}

export function getRecipe(store: Store, id: string) {
  return store.call<StoredRecipe>("get_recipe", { p_id: id });
}

export function setRecipeFavourite(store: Store, id: string, payload: unknown) {
  const fields = z
    .strictObject({ version, favourite: z.boolean() })
    .parse(payload);
  return store.call<RecipeFavouriteResult>("set_recipe_favourite", {
    p_id: id,
    p_version: fields.version,
    p_favourite: fields.favourite,
  });
}

export function listDrafts(store: Store) {
  return store.call<DraftSummary[]>("list_drafts");
}

export function getDraft(store: Store, id: string) {
  return store.call<DraftState>("get_draft", { p_id: id });
}

export function putDraft(store: Store, id: string, payload: unknown) {
  const { revision: expected, draft } = draftWrite.parse(payload);
  if (draft.form.id !== id)
    throw new HttpError(400, "La recette ne correspond pas à ce brouillon.");
  return store.call<DraftState>("put_draft", {
    p_id: id,
    p_revision: expected,
    p_recipe_id: draft.base?.recipeId ?? null,
    p_base_version: draft.base?.version ?? null,
    p_form: draft.form,
  });
}

export function discardDraft(store: Store, id: string, payload: unknown) {
  const { revision: expected } = z.strictObject({ revision }).parse(payload);
  return store.call<DraftState>("discard_draft", {
    p_id: id,
    p_revision: expected,
  });
}

export function saveRecipe(store: Store, payload: unknown, id?: string) {
  const { revision: expected, draft } = draftWrite.parse(payload);
  const base = draft.base;
  if ((id === undefined && base) || (id !== undefined && base?.recipeId !== id))
    throw new HttpError(400, "La recette ne correspond pas à ce brouillon.");
  const recipe = parseSavedForm(draft.form);
  if (!recipe.success) throw recipe.error;
  return store.call<{ recipe: StoredRecipe; revision: number }>("save_recipe", {
    p_revision: expected,
    p_recipe_id: base?.recipeId ?? null,
    p_base_version: base?.version ?? null,
    p_recipe: recipe.data,
  });
}

export function deleteRecipe(store: Store, id: string, payload: unknown) {
  const { version: expected } = z.strictObject({ version }).parse(payload);
  return store.call<{ deleted: true }>("delete_recipe", {
    p_id: id,
    p_version: expected,
  });
}
