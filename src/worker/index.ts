import { ZodError } from "zod";
import { ingredientId, recipeId } from "../cloud/schema";
import { authAction, sessionFor, type Env } from "./auth";
import { HttpError, missing } from "./database";
import {
  getPreferences,
  listIngredients,
  putPreferences,
  saveIngredient,
} from "./ingredients";
import {
  deleteRecipe,
  discardDraft,
  getDraft,
  getRecipe,
  listRecipes,
  putDraft,
  saveRecipe,
} from "./recipes";

async function readBody(request: Request) {
  // All mutations come from Cookd's same-origin JSON client.
  const origin = request.headers.get("Origin");
  if (origin !== new URL(request.url).origin)
    throw new HttpError(403, "Cette requête doit provenir de Cookd.");
  if (
    request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    throw new HttpError(415, "Envoyez les données au format JSON.");
  const maxBytes = new URL(request.url).pathname.startsWith("/api/auth/")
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

export async function handle(request: Request, env: Env) {
  const url = new URL(request.url);
  if (url.pathname !== "/api" && !url.pathname.startsWith("/api/"))
    return env.ASSETS.fetch(request);
  const [, , resource, id, ...extra] = url.pathname.split("/");
  const method = request.method;
  try {
    if (extra.length) throw missing();
    if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method))
      throw new HttpError(405, "Cette méthode est indisponible.");
    if (resource === "auth" && method === "POST" && id)
      return await authAction(request, env, id, await readBody(request));

    const { account, store } = await sessionFor(request, env);
    const expectedAccount = request.headers.get("X-Cookd-Account");
    if (expectedAccount && expectedAccount !== account.id)
      throw new HttpError(401, "Reconnectez-vous au compte de cette cuisine.");
    if (resource === "me" && !id && method === "GET") {
      await store.call<string>("account");
      return json(account);
    }
    if (resource === "draft" && !id) {
      if (method === "GET") return json(await getDraft(store));
      if (method === "PUT")
        return json(await putDraft(store, await readBody(request)));
      if (method === "DELETE")
        return json(await discardDraft(store, await readBody(request)));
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
      if (recipe && method === "DELETE")
        return json(await deleteRecipe(store, recipe, await readBody(request)));
    }
    if (resource === "ingredients") {
      if (!id && method === "GET") return json(await listIngredients(store));
      if (!id && method === "POST")
        return json(await saveIngredient(store, await readBody(request)), 201);
      if (id && method === "PATCH")
        return json(
          await saveIngredient(
            store,
            await readBody(request),
            ingredientId.parse(id),
          ),
        );
    }
    if (resource === "preferences" && !id) {
      if (method === "GET") return json(await getPreferences(store));
      if (method === "PUT")
        return json(await putPreferences(store, await readBody(request)));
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
