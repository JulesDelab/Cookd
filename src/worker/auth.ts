import { z } from "zod";
import { HttpError, Store, projectUrl, type SupabaseConfig } from "./database";

export type Env = SupabaseConfig & {
  ASSETS: { fetch(request: Request): Promise<Response> };
};

const email = z.email().max(254);
const providerUser = z.object({ id: z.uuid(), email });
const registeredUser = z.object({ is_anonymous: z.literal(false) });
const providerSession = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  user: z.unknown(),
});
type ProviderSession = z.infer<typeof providerSession>;
const activeSessionCookie = "cookd_session";
const activeSessionId = z.uuid();
const unavailable = () =>
  new HttpError(
    503,
    "Le service de connexion est temporairement indisponible.",
  );

export const authActions = z.enum([
  "send-code",
  "verify-code",
  "refresh",
  "sign-out",
]);

function requireRegisteredUser(user: unknown) {
  if (!registeredUser.safeParse(user).success)
    throw new HttpError(
      401,
      "Connectez-vous par courriel pour ouvrir votre cuisine.",
    );
}

async function registeredSession(response: Response) {
  const session = providerSession.parse(await response.json());
  requireRegisteredUser(session.user);
  return session;
}

async function authFailure(
  response: Response,
  action: "user" | "verify-code" | "refresh" | "send-code",
): Promise<never> {
  const body = (await response.json().catch(() => null)) as {
    code?: unknown;
  } | null;
  const code = typeof body?.code === "string" ? body.code : "";
  if (response.status === 429)
    throw new HttpError(429, "Trop de requêtes. Réessayez dans un instant.");
  if (action === "send-code" || action === "verify-code") {
    if (code === "email_address_invalid")
      throw new HttpError(422, "Utilisez une autre adresse courriel.");
    if (code === "email_address_not_authorized")
      throw new HttpError(
        403,
        "Le service de connexion ne peut pas envoyer de code à cette adresse courriel.",
      );
  }
  const expired =
    action === "user"
      ? ["bad_jwt", "session_expired", "session_not_found"]
      : action === "refresh"
        ? [
            "refresh_token_not_found",
            "refresh_token_already_used",
            "session_expired",
            "session_not_found",
          ]
        : action === "verify-code"
          ? ["otp_expired"]
          : [];
  if (expired.includes(code))
    throw new HttpError(
      401,
      action === "verify-code"
        ? "Le code est invalide ou expiré."
        : "Votre session a expiré. Reconnectez-vous.",
    );
  console.error("Cookd Auth provider failure", {
    action,
    status: response.status,
  });
  throw unavailable();
}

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
    console.error("Cookd Auth provider unavailable", {
      operation: path.split("?")[0],
    });
    throw unavailable();
  });
  if (
    response.status >= 500 ||
    (response.status >= 300 && response.status < 400)
  ) {
    console.error("Cookd Auth provider failure", {
      operation: path.split("?")[0],
      status: response.status,
    });
    throw unavailable();
  }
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

function tokenCookieNames(session: string) {
  return {
    access: `cookd_access_${session}`,
    refresh: `cookd_refresh_${session}`,
  };
}

function requestSession(request: Request) {
  const active = activeSessionId.safeParse(
    cookie(request, activeSessionCookie),
  );
  if (!active.success) return {};
  const names = tokenCookieNames(active.data);
  return {
    names,
    access: cookie(request, names.access),
    refresh: cookie(request, names.refresh),
  };
}

function sessionCookies(request: Request) {
  const url = new URL(request.url);
  const local =
    url.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  const attrs = "HttpOnly; SameSite=Strict" + (local ? "" : "; Secure");
  const headers = new Headers({ "Cache-Control": "no-store" });
  function set(name: string, value: string, path: string, maxAge: number) {
    headers.append(
      "Set-Cookie",
      `${name}=${value}; Path=${path}; Max-Age=${maxAge}; ${attrs}`,
    );
  }
  return {
    headers,
    // Refresh never writes this cookie. A late refresh can only update its old
    // token pair, even if the browser has already signed out or signed in again.
    setActive(active?: string) {
      set(activeSessionCookie, active ?? "", "/api", active ? 400 * 86400 : 0);
    },
    setTokens(
      names: ReturnType<typeof tokenCookieNames>,
      session?: ProviderSession,
    ) {
      set(
        names.access,
        session?.access_token ?? "",
        "/api",
        session?.expires_in ?? 0,
      );
      set(
        names.refresh,
        session?.refresh_token ?? "",
        "/api/auth",
        session ? 30 * 86400 : 0,
      );
    },
  };
}

function refreshTokens(env: Env, refresh: string) {
  return provider(env, "/token?grant_type=refresh_token", {
    refresh_token: refresh,
  });
}

async function accountForAccess(env: Env, access: string) {
  const response = await provider(env, "/user", undefined, access);
  if (!response.ok) await authFailure(response, "user");
  const user: unknown = await response.json();
  requireRegisteredUser(user);
  return providerUser.parse(user);
}

function ignoreExpiredSession(error: unknown) {
  if (!(error instanceof HttpError) || error.status !== 401) throw error;
}

const wrongAccount = "Reconnectez-vous au compte de cette cuisine.";

export function requireExpectedAccount(request: Request, accountId: string) {
  const expected = request.headers.get("X-Cookd-Account");
  if (expected && expected !== accountId)
    throw new HttpError(401, wrongAccount);
}

async function signOut(request: Request, env: Env) {
  const session = requestSession(request);
  const { names } = session;
  const cookies = sessionCookies(request);
  const expected = request.headers.get("X-Cookd-Account");
  let { access, refresh } = session;

  if (expected) {
    let account = access
      ? await accountForAccess(env, access).catch(ignoreExpiredSession)
      : undefined;
    if (!account) {
      access = undefined;
      if (refresh && names) {
        const response = await refreshTokens(env, refresh);
        refresh = undefined;
        if (response.ok) {
          const renewed = await registeredSession(response);
          account = providerUser.parse(renewed.user);
          access = renewed.access_token;
          // Refresh may rotate the token even if the active account differs.
          if (account.id !== expected) cookies.setTokens(names, renewed);
        } else {
          await authFailure(response, "refresh").catch(ignoreExpiredSession);
        }
      }
    }
    if (account && account.id !== expected)
      return Response.json(
        { error: wrongAccount },
        { status: 401, headers: cookies.headers },
      );
  }

  cookies.setActive();
  if (names) cookies.setTokens(names);
  let revoked = !session.access && !session.refresh;
  if (!revoked) {
    try {
      const logout = (token: string) =>
        provider(env, "/logout?scope=local", {}, token);
      let response = access ? await logout(access) : undefined;
      if (
        refresh &&
        (!response || response.status === 401 || response.status === 403)
      ) {
        const renewed = await refreshTokens(env, refresh);
        response = renewed.ok
          ? await logout(
              providerSession.parse(await renewed.json()).access_token,
            )
          : renewed;
      }
      revoked = response?.ok ?? false;
      if (!revoked)
        console.warn("Cookd Auth logout not confirmed", {
          status: response?.status,
        });
    } catch {
      console.warn("Cookd Auth logout not confirmed");
    }
  }
  if (!revoked)
    return Response.json(
      { revoked: false },
      { status: 200, headers: cookies.headers },
    );
  return new Response(null, { status: 204, headers: cookies.headers });
}

export async function authAction(
  request: Request,
  env: Env,
  action: z.infer<typeof authActions>,
  body: unknown,
) {
  if (action === "sign-out") return signOut(request, env);
  if (action === "send-code") {
    const fields = z.strictObject({ email }).parse(body);
    const response = await provider(env, "/otp", {
      ...fields,
      create_user: true,
    });
    if (!response.ok) await authFailure(response, "send-code");
    return new Response(null, { status: 204 });
  }

  const current = requestSession(request);
  const cookies = sessionCookies(request);
  if (action === "refresh") {
    if (!current.refresh || !current.names)
      throw new HttpError(401, "Votre session a expiré. Reconnectez-vous.");
    const response = await refreshTokens(env, current.refresh);
    if (!response.ok) await authFailure(response, action);
    cookies.setTokens(current.names, await registeredSession(response));
    return new Response(null, { status: 204, headers: cookies.headers });
  }
  const fields = z
    .strictObject({ email, token: z.string().regex(/^\d{6}$/) })
    .parse(body);
  const response = await provider(env, "/verify", { ...fields, type: "email" });
  if (!response.ok) await authFailure(response, action);
  const session = await registeredSession(response);
  await new Store(env, session.access_token).call<string>("account");
  if (current.names && (current.access || current.refresh))
    cookies.setTokens(current.names);
  const next = crypto.randomUUID();
  cookies.setActive(next);
  cookies.setTokens(tokenCookieNames(next), session);
  return new Response(null, {
    status: 204,
    headers: cookies.headers,
  });
}

export async function sessionFor(request: Request, env: Env) {
  const { access } = requestSession(request);
  if (!access) throw new HttpError(401, "Connectez-vous à Cookd.");
  const account = await accountForAccess(env, access);
  return { account, store: new Store(env, access) };
}
