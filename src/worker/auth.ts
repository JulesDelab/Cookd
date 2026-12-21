import { z } from "zod";
import { HttpError, Store, projectUrl, type SupabaseConfig } from "./database";

export type Env = SupabaseConfig & {
  ASSETS: { fetch(request: Request): Promise<Response> };
};

const email = z.email().max(254);
const providerUser = z.object({ id: z.uuid(), email });
const providerSession = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().int().positive(),
});
const accessCookie = "cookd_access";
const refreshCookie = "cookd_refresh";

async function provider(
  env: Env,
  path: string,
  payload?: unknown,
  access?: string,
) {
  const headers = new Headers({ apikey: env.SUPABASE_PUBLISHABLE_KEY ?? "" });
  if (access) headers.set("Authorization", "Bearer " + access);
  if (payload !== undefined) headers.set("Content-Type", "application/json");
  const url = projectUrl(env, "/auth/v1" + path);
  const response = await fetch(url.href, {
    method: payload === undefined ? "GET" : "POST",
    headers,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    redirect: "manual",
  }).catch(() => {
    throw new HttpError(
      503,
      "Le service de connexion est temporairement indisponible.",
    );
  });
  if (
    response.status >= 500 ||
    (response.status >= 300 && response.status < 400)
  )
    throw new HttpError(
      503,
      "Le service de connexion est temporairement indisponible.",
    );
  return response;
}

function cookie(request: Request, name: string) {
  const pair = request.headers
    .get("Cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(name + "="));
  return pair?.slice(name.length + 1);
}

function sessionCookies(
  request: Request,
  access = "",
  refresh = "",
  expires = 0,
) {
  const url = new URL(request.url);
  const local =
    url.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  const attrs = "HttpOnly; SameSite=Strict" + (local ? "" : "; Secure");
  const headers = new Headers({ "Cache-Control": "no-store" });
  headers.append(
    "Set-Cookie",
    accessCookie +
      "=" +
      access +
      "; Path=/api; Max-Age=" +
      expires +
      "; " +
      attrs,
  );
  headers.append(
    "Set-Cookie",
    refreshCookie +
      "=" +
      refresh +
      "; Path=/api/auth; Max-Age=" +
      (refresh ? 30 * 86400 : 0) +
      "; " +
      attrs,
  );
  return headers;
}

export async function authAction(
  request: Request,
  env: Env,
  action: string,
  body: unknown,
) {
  if (action === "sign-out") {
    const access = cookie(request, accessCookie);
    if (access)
      await provider(env, "/logout?scope=local", {}, access).catch(() => {});
    return new Response(null, {
      status: 204,
      headers: sessionCookies(request),
    });
  }
  if (action === "send-code") {
    const fields = z.strictObject({ email }).parse(body);
    const response = await provider(env, "/otp", {
      ...fields,
      create_user: true,
    });
    if (!response.ok)
      throw new HttpError(
        response.status === 429 ? 429 : 400,
        "Impossible d’envoyer un code pour le moment. Vérifiez l’adresse et réessayez.",
      );
    return new Response(null, { status: 204 });
  }

  let response: Response;
  if (action === "verify-code") {
    const fields = z
      .strictObject({ email, token: z.string().regex(/^\d{6}$/) })
      .parse(body);
    response = await provider(env, "/verify", { ...fields, type: "email" });
  } else if (action === "refresh") {
    const refresh = cookie(request, refreshCookie);
    if (!refresh)
      throw new HttpError(401, "Votre session a expiré. Reconnectez-vous.");
    response = await provider(env, "/token?grant_type=refresh_token", {
      refresh_token: refresh,
    });
  } else {
    throw new HttpError(404, "Cette page est introuvable.");
  }
  if (!response.ok)
    throw new HttpError(
      response.status === 429 ? 429 : 401,
      action === "verify-code"
        ? "Le code est invalide ou expiré."
        : "Votre session a expiré. Reconnectez-vous.",
    );
  const session = providerSession.parse(await response.json());
  if (action === "verify-code")
    await new Store(env, session.access_token).call<string>("account");
  return new Response(null, {
    status: 204,
    headers: sessionCookies(
      request,
      session.access_token,
      session.refresh_token,
      session.expires_in,
    ),
  });
}

export async function sessionFor(request: Request, env: Env) {
  const access = cookie(request, accessCookie);
  if (!access) throw new HttpError(401, "Connectez-vous à Cookd.");
  const response = await provider(env, "/user", undefined, access);
  if (!response.ok)
    throw new HttpError(401, "Votre session a expiré. Reconnectez-vous.");
  const account = providerUser.parse(await response.json());
  return { account, store: new Store(env, access) };
}
