import { z } from "zod";
import {
  accountDeletionConfirmation,
  displayNameTaken,
  maximumPasswordBytes,
  minimumPasswordLength,
  passwordError,
  passwordLengthError,
} from "../app/profile";
import { HttpError, Store, projectUrl, type SupabaseConfig } from "./database";
import {
  avatarBucket,
  avatarKey,
  readDisplayName,
  getProfile,
} from "./profile";

export type Env = SupabaseConfig & {
  SUPABASE_SECRET_KEY?: string;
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
  "sign-up",
  "sign-in",
  "confirm-email",
  "request-password-reset",
  "reset-password",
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
  action: z.infer<typeof authActions> | "user",
): Promise<never> {
  const body = (await response.json().catch(() => null)) as {
    code?: unknown;
    error_code?: unknown;
  } | null;
  const errorCode = body?.error_code ?? body?.code;
  const code = typeof errorCode === "string" ? errorCode : "";
  if (response.status === 429)
    throw new HttpError(429, "Trop de requêtes. Réessayez dans un instant.");
  if (action === "sign-up" || action === "request-password-reset") {
    if (code === "email_address_invalid")
      throw new HttpError(422, "Utilisez une autre adresse courriel.");
    if (code === "email_address_not_authorized")
      throw new HttpError(
        403,
        "Le service de connexion ne peut pas envoyer de message à cette adresse courriel.",
      );
  }
  if (action === "sign-in" && code === "invalid_credentials")
    throw new HttpError(
      401,
      "L’adresse courriel ou le mot de passe est invalide.",
    );
  if (action === "sign-in" && code === "email_not_confirmed")
    throw new HttpError(
      403,
      "Confirmez votre adresse courriel avant de vous connecter.",
    );
  if (code === "weak_password")
    throw new HttpError(422, "Choisissez un mot de passe plus robuste.");
  if (action === "reset-password" && code === "same_password")
    throw new HttpError(
      422,
      "Choisissez un mot de passe différent du mot de passe actuel.",
    );
  if (
    (action === "confirm-email" || action === "reset-password") &&
    ["otp_expired", "validation_failed"].includes(code)
  )
    throw new HttpError(401, "Ce lien est invalide ou expiré.");
  const expired =
    action === "user"
      ? ["bad_jwt", "session_expired", "session_not_found", "user_not_found"]
      : action === "refresh"
        ? [
            "refresh_token_not_found",
            "refresh_token_already_used",
            "session_expired",
            "session_not_found",
          ]
        : [];
  if (expired.includes(code))
    throw new HttpError(401, "Votre session a expiré. Reconnectez-vous.");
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
  method = payload === undefined ? "GET" : "POST",
) {
  const headers = new Headers({ apikey: env.SUPABASE_PUBLISHABLE_KEY ?? "" });
  if (access) headers.set("Authorization", "Bearer " + access);
  if (payload !== undefined) headers.set("Content-Type", "application/json");
  const url = projectUrl(env, "/auth/v1" + path);
  const response = await fetch(url.href, {
    method,
    headers,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    redirect: "manual",
  }).catch(() => {
    console.error("Cookd Auth provider unavailable", {
      operation: path.split("?")[0],
    });
    throw unavailable();
  });
  if (response.status >= 300 && response.status < 400) {
    console.error("Cookd Auth provider failure", {
      operation: path.split("?")[0],
      status: response.status,
    });
    throw unavailable();
  }
  return response;
}

const link = z.string().regex(/^[a-z0-9_-]{16,160}$/i);

function readPassword(password: string, minimum = 1) {
  if ([...password].length < minimum) throw new HttpError(422, passwordError);
  if (new TextEncoder().encode(password).byteLength > maximumPasswordBytes)
    throw new HttpError(422, passwordLengthError);
  return password;
}

function emailRedirect(request: Request) {
  const url = new URL("/", request.url);
  return "?redirect_to=" + encodeURIComponent(url.href);
}

async function verifyLink(
  env: Env,
  tokenHash: string,
  type: "email" | "recovery",
) {
  const response = await provider(env, "/verify", {
    token_hash: tokenHash,
    type,
  });
  if (!response.ok)
    await authFailure(
      response,
      type === "email" ? "confirm-email" : "reset-password",
    );
  return registeredSession(response);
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
    setRecovery(tokenHash: string, access?: string) {
      set(
        "cookd_recovery",
        access ? tokenHash + "." + access : "",
        "/api/auth/reset-password",
        access ? 600 : 0,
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

export async function deleteAccount(
  request: Request,
  env: Env,
  accountId: string,
  payload: unknown,
) {
  if (request.headers.get("X-Cookd-Account") !== accountId)
    throw new HttpError(401, wrongAccount);
  const { confirmation } = z
    .strictObject({ confirmation: z.string() })
    .parse(payload);
  if (confirmation !== accountDeletionConfirmation)
    throw new HttpError(422, "Saisissez SUPPRIMER pour confirmer.");
  const secret = env.SUPABASE_SECRET_KEY;
  if (!secret)
    throw new HttpError(
      503,
      "La suppression de compte est temporairement indisponible.",
    );

  const deletionFailure = () =>
    new HttpError(503, "La suppression n’a pas pu être confirmée. Réessayez.");
  async function remove(path: string, body: unknown) {
    return fetch(projectUrl(env, path), {
      method: "DELETE",
      headers: { apikey: secret!, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      redirect: "manual",
    }).catch(() => {
      throw deletionFailure();
    });
  }

  const admin = new Store({
    SUPABASE_URL: env.SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: secret,
  });
  await admin
    .call<boolean>("prepare_account_deletion", { p_id: accountId })
    .catch(() => {
      throw deletionFailure();
    });
  const avatar = await remove("/storage/v1/object/" + avatarBucket, {
    prefixes: [avatarKey(accountId)],
  });
  if (!avatar.ok) throw deletionFailure();
  const auth = await remove("/auth/v1/admin/users/" + accountId, {
    should_soft_delete: false,
  });
  if (!auth.ok) {
    const failure = await auth.json().catch(() => null);
    if (
      auth.status !== 404 ||
      (failure?.error_code ?? failure?.code) !== "user_not_found"
    )
      throw deletionFailure();
  }

  // Auth hard deletion removes every session and refresh token for this user.
  const { names } = requestSession(request);
  const cookies = sessionCookies(request);
  if (names) cookies.setTokens(names);
  cookies.setActive();
  cookies.setRecovery("");
  return new Response(null, { status: 204, headers: cookies.headers });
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
  const noContent = () =>
    new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
  if (action === "request-password-reset") {
    const fields = z.strictObject({ email }).parse(body);
    const response = await provider(
      env,
      "/recover" + emailRedirect(request),
      fields,
    );
    if (!response.ok) await authFailure(response, action);
    return noContent();
  }

  const current = requestSession(request);
  const cookies = sessionCookies(request);
  if (action === "reset-password") {
    const fields = z
      .strictObject({ tokenHash: link, password: z.string() })
      .parse(body);
    const password = readPassword(fields.password, minimumPasswordLength);
    const stored = cookie(request, "cookd_recovery");
    const prefix = fields.tokenHash + ".";
    const access = stored?.startsWith(prefix)
      ? stored.slice(prefix.length)
      : (await verifyLink(env, fields.tokenHash, "recovery")).access_token;
    try {
      const response = await provider(
        env,
        "/user",
        { password },
        access,
        "PUT",
      );
      if (!response.ok) {
        if (response.status === 401 || response.status === 403)
          throw new HttpError(401, "Ce lien est invalide ou expiré.");
        await authFailure(response, action);
      }
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      cookies.setRecovery(
        fields.tokenHash,
        error.status === 401 ? undefined : access,
      );
      return Response.json(
        { error: error.message },
        { status: error.status, headers: cookies.headers },
      );
    }
    cookies.setRecovery(fields.tokenHash);
    // The recovery grant can only update the password through Cookd. The user
    // signs in separately with the new password.
    await provider(env, "/logout?scope=local", {}, access).catch(() => {});
    return new Response(null, { status: 204, headers: cookies.headers });
  }
  if (action === "refresh") {
    if (!current.refresh || !current.names)
      throw new HttpError(401, "Votre session a expiré. Reconnectez-vous.");
    const response = await refreshTokens(env, current.refresh);
    if (!response.ok) await authFailure(response, action);
    cookies.setTokens(current.names, await registeredSession(response));
    return new Response(null, { status: 204, headers: cookies.headers });
  }
  let session: ProviderSession;
  if (action === "sign-up") {
    const fields = z
      .strictObject({ email, password: z.string(), displayName: z.string() })
      .parse(body);
    const password = readPassword(fields.password, minimumPasswordLength);
    const name = readDisplayName(fields.displayName);
    const checkName = async () => {
      if (
        !(await new Store(env).call<boolean>("display_name_available", {
          p_display_name: name,
        }))
      )
        throw new HttpError(409, displayNameTaken);
    };
    await checkName();
    const response = await provider(env, "/signup" + emailRedirect(request), {
      email: fields.email,
      password,
      data: { display_name: name },
    });
    if (!response.ok) {
      // Two signups can pass the availability check before Auth inserts them.
      if (response.status >= 500) await checkName();
      await authFailure(response, action);
    }
    const result: unknown = await response.json();
    if (!providerSession.safeParse(result).success) return noContent();
    session = providerSession.parse(result);
    requireRegisteredUser(session.user);
  } else if (action === "confirm-email") {
    const { tokenHash } = z.strictObject({ tokenHash: link }).parse(body);
    session = await verifyLink(env, tokenHash, "email");
  } else {
    const fields = z.strictObject({ email, password: z.string() }).parse(body);
    const response = await provider(env, "/token?grant_type=password", {
      ...fields,
      password: readPassword(fields.password),
    });
    if (!response.ok) await authFailure(response, action);
    session = await registeredSession(response);
  }
  const user = providerUser.parse(session.user);
  requireExpectedAccount(request, user.id);
  const account = await getProfile(new Store(env, session.access_token), user);
  if (current.names && (current.access || current.refresh))
    cookies.setTokens(current.names);
  const next = crypto.randomUUID();
  cookies.setActive(next);
  cookies.setTokens(tokenCookieNames(next), session);
  return Response.json(account, { headers: cookies.headers });
}

export async function sessionFor(request: Request, env: Env) {
  const { access } = requestSession(request);
  if (!access) throw new HttpError(401, "Connectez-vous à Cookd.");
  const account = await accountForAccess(env, access);
  return { account, store: new Store(env, access), access };
}
