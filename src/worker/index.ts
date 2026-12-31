import { z, ZodError } from "zod";
import { ingredientId, recipeId } from "../app/schema";
import { groceryItemId } from "../app/grocery";
import {
  deleteGroceryItem,
  finishGroceryShopping,
  getGroceryList,
  pasteGroceryItems,
  saveGroceryItem,
  saveGroceryNote,
  saveGroceryOrder,
  saveGroceryState,
} from "./grocery";
import {
  authAction,
  authActions,
  deleteAccount,
  requireExpectedAccount,
  sessionFor,
  type Env,
} from "./auth";
import { HttpError, missing } from "./database";
import { avatarRequest, getProfile, renameProfile } from "./profile";
import {
  getPreferences,
  listIngredients,
  deleteIngredient,
  putPreferences,
  resolvePastedIngredients,
  saveIngredient,
} from "./ingredients";
import {
  deleteRecipe,
  discardDraft,
  getDraft,
  getRecipe,
  listDrafts,
  listRecipes,
  putDraft,
  saveRecipe,
  setRecipeFavourite,
} from "./recipes";
import {
  deletePantry,
  getCookingSession,
  getPantry,
  putCookingSession,
  putPantry,
} from "./planning";

function requireSameOrigin(request: Request) {
  const origin = request.headers.get("Origin");
  if (origin !== new URL(request.url).origin)
    throw new HttpError(403, "Cette requête doit provenir de Cookd.");
}

async function readBody(request: Request) {
  requireSameOrigin(request);
  if (
    request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    throw new HttpError(415, "Envoyez les données au format JSON.");
  const path = new URL(request.url).pathname;
  const maxBytes =
    path.startsWith("/api/auth/") || path === "/api/me"
      ? 4096
      : 62 * 1024 * 1024;
  if (Number(request.headers.get("Content-Length")) > maxBytes)
    throw new HttpError(413, "Ce formulaire est trop volumineux.");
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "Le formulaire est vide.");
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      throw new HttpError(413, "Ce formulaire est trop volumineux.");
    }
    chunks.push(decoder.decode(value, { stream: true }));
  }
  try {
    return JSON.parse(chunks.join("") + decoder.decode());
  } catch {
    throw new HttpError(400, "Le formulaire JSON est invalide.");
  }
}

const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });

const kitchenRoots = new Set([
  "me",
  "draft",
  "recipes",
  "ingredients",
  "preferences",
  "pantry",
  "grocery-list",
]);
const kitchenRecords = new Set([
  "draft",
  "recipes",
  "ingredients",
  "pantry",
  "shopping",
]);
const groceryActions = new Set(["order", "state", "finish"]);

export async function handle(request: Request, env: Env) {
  const url = new URL(request.url);
  if (url.pathname !== "/api" && !url.pathname.startsWith("/api/"))
    return env.ASSETS.fetch(request);
  const [, , resource, id, ...extra] = url.pathname.split("/");
  const method = request.method;
  try {
    if (extra.length) throw missing();
    const auth = resource === "auth" ? authActions.safeParse(id) : undefined;
    const kitchen =
      id === undefined
        ? kitchenRoots.has(resource)
        : (resource === "me" && id === "avatar") ||
          (resource === "ingredients" && id === "paste") ||
          (resource === "grocery-list" &&
            (groceryActions.has(id) || groceryItemId.safeParse(id).success)) ||
          (kitchenRecords.has(resource) && recipeId.safeParse(id).success);
    if (!auth?.success && !kitchen) throw missing();
    if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method))
      throw new HttpError(405, "Cette méthode est indisponible.");
    if (auth?.success) {
      if (method !== "POST")
        throw new HttpError(405, "Cette méthode est indisponible.");
      return await authAction(request, env, auth.data, await readBody(request));
    }

    const { account, store, access } = await sessionFor(request, env);
    requireExpectedAccount(request, account.id);
    if (resource === "me") {
      if (!id && method === "GET")
        return json(await getProfile(store, account));
      if (!id && method === "PATCH") {
        const { displayName } = z
          .strictObject({ displayName: z.string() })
          .parse(await readBody(request));
        return json(await renameProfile(store, account, displayName));
      }
      if (!id && method === "DELETE")
        return await deleteAccount(
          request,
          env,
          account.id,
          await readBody(request),
        );
      if (id === "avatar") {
        if (method === "GET") {
          return await avatarRequest(request, env, account, access);
        }
        if (method === "PUT" || method === "DELETE") {
          requireSameOrigin(request);
          await avatarRequest(request, env, account, access);
          return json(await getProfile(store, account));
        }
      }
    }
    if (resource === "draft") {
      if (!id && method === "GET") return json(await listDrafts(store));
      if (id && method === "GET") return json(await getDraft(store, id));
      if (id && method === "PUT")
        return json(await putDraft(store, id, await readBody(request)));
      if (id && method === "DELETE")
        return json(await discardDraft(store, id, await readBody(request)));
    }
    if (resource === "recipes") {
      const recipe = id ? recipeId.parse(id) : undefined;
      if (!recipe && method === "GET")
        return json(await listRecipes(store, url.searchParams));
      if (!recipe && method === "POST")
        return json(await saveRecipe(store, await readBody(request)), 201);
      if (recipe && method === "GET")
        return json(await getRecipe(store, recipe));
      if (recipe && method === "PUT")
        return json(await saveRecipe(store, await readBody(request), recipe));
      if (recipe && method === "PATCH")
        return json(
          await setRecipeFavourite(store, recipe, await readBody(request)),
        );
      if (recipe && method === "DELETE")
        return json(await deleteRecipe(store, recipe, await readBody(request)));
    }
    if (resource === "ingredients") {
      if (id === "paste" && method === "POST")
        return json(
          await resolvePastedIngredients(store, await readBody(request)),
        );
      if (!id && method === "GET") return json(await listIngredients(store));
      if (!id && method === "POST")
        return json(await saveIngredient(store, await readBody(request)), 201);
      if (id && id !== "paste" && method === "PATCH")
        return json(
          await saveIngredient(
            store,
            await readBody(request),
            ingredientId.parse(id),
          ),
        );
      if (id && id !== "paste" && method === "DELETE")
        return json(
          await deleteIngredient(
            store,
            ingredientId.parse(id),
            await readBody(request),
          ),
        );
    }
    if (resource === "preferences" && !id) {
      if (method === "GET") return json(await getPreferences(store));
      if (method === "PUT")
        return json(await putPreferences(store, await readBody(request)));
    }
    if (resource === "pantry") {
      if (!id && method === "GET") return json(await getPantry(store));
      if (id && method === "PUT")
        return json(
          await putPantry(
            store,
            ingredientId.parse(id),
            await readBody(request),
          ),
        );
      if (id && method === "DELETE")
        return json(
          await deletePantry(
            store,
            ingredientId.parse(id),
            await readBody(request),
          ),
        );
    }
    if (resource === "grocery-list") {
      if (!id && method === "GET") return json(await getGroceryList(store));
      if (!id && method === "POST")
        return json(await pasteGroceryItems(store, await readBody(request)));
      if (!id && method === "PATCH")
        return json(await saveGroceryNote(store, await readBody(request)));
      if (id === "order" && method === "PUT")
        return json(await saveGroceryOrder(store, await readBody(request)));
      if (id === "state" && method === "PUT")
        return json(await saveGroceryState(store, await readBody(request)));
      if (id === "finish" && method === "POST")
        return json(
          await finishGroceryShopping(store, await readBody(request)),
        );
      if (id && !groceryActions.has(id) && method === "PUT")
        return json(await saveGroceryItem(store, id, await readBody(request)));
      if (id && !groceryActions.has(id) && method === "DELETE")
        return json(
          await deleteGroceryItem(store, id, await readBody(request)),
        );
    }
    if (resource === "shopping") {
      if (id && method === "GET")
        return json(await getCookingSession(store, recipeId.parse(id)));
      if (id && method === "PUT")
        return json(
          await putCookingSession(
            store,
            recipeId.parse(id),
            await readBody(request),
          ),
        );
    }
    throw missing();
  } catch (error) {
    if (error instanceof HttpError)
      return json({ error: error.message }, error.status);
    if (error instanceof ZodError)
      return json(
        {
          error: "Vérifiez les champs et les limites du formulaire.",
          fields: error.issues.map(({ path, code }) => ({ path, code })),
        },
        422,
      );
    console.error(
      "Cookd API failure",
      error instanceof Error ? error.name : typeof error,
    );
    return json(
      { error: "Cookd n’a pas pu terminer cette opération. Réessayez." },
      500,
    );
  }
}

export default { fetch: handle };
