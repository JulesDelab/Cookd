import assert from "node:assert/strict";
import { test } from "node:test";
import { newForm } from "../src/domain/model";
import { ApiError, apiClient } from "../src/app/client";
import { handle } from "../src/worker";
import type { Env } from "../src/worker/auth";

const origin = "https://cookd.test";
const provider = "https://supabase.test";
const id = "00000000-0000-4000-8000-000000000001";
const sessionId = "00000000-0000-4000-8000-000000000002";
const identity = { id, email: "cook@example.test" };
const registeredIdentity = { ...identity, is_anonymous: false };
const env: Env = {
  ASSETS: { fetch: async () => new Response("assets") },
  SUPABASE_URL: provider,
  SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
};

function request(
  path: string,
  method: string,
  body?: unknown,
  originHeader = origin,
  owner = id,
) {
  return handle(
    new Request(origin + path, {
      method,
      headers: {
        Cookie: `cookd_session=${sessionId}; cookd_access_${sessionId}=caller_session`,
        "Content-Type": "application/json",
        "X-Cookd-Account": owner,
        Origin: originHeader,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );
}

function applyCookies(jar: Map<string, string>, response: Response) {
  for (const cookie of response.headers.getSetCookie()) {
    const [pair] = cookie.split(";");
    const name = pair.slice(0, pair.indexOf("="));
    if (cookie.includes("Max-Age=0")) jar.delete(name);
    else jar.set(name, pair);
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

test("Worker confirms the Auth UUID and uses the caller's token for Postgres RPC", async (t) => {
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const target = new URL(url);
    assert.equal(target.origin, provider);
    paths.push(target.pathname);
    const headers = new Headers(init.headers);
    assert.equal(headers.get("Authorization"), "Bearer caller_session");
    assert.equal(headers.get("apikey"), "test-publishable-key");
    assert.equal(init.redirect, "manual");
    if (target.pathname === "/auth/v1/user")
      return Response.json(registeredIdentity);
    assert.equal(target.pathname, "/rest/v1/rpc/cookd_account");
    assert.equal(init.method, "POST");
    assert.equal(init.body, "{}");
    return Response.json(id);
  });

  assert.deepEqual(await (await request("/api/me", "GET")).json(), identity);
  assert.deepEqual(paths, ["/auth/v1/user", "/rest/v1/rpc/cookd_account"]);
  paths.length = 0;
  assert.equal(
    (await request("/api/me", "GET", undefined, origin, crypto.randomUUID()))
      .status,
    401,
  );
  assert.deepEqual(paths, ["/auth/v1/user"]);
});

test("The Worker sends raw drafts unchanged and surfaces Postgres revision conflicts", async (t) => {
  const form = newForm();
  form.portions = "1/";
  form.ingredients[0].amount = "1/";
  form.tags = "unfinished, ";
  const draft = { form, base: null };
  let rpcCalls = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === provider + "/auth/v1/user")
      return Response.json(registeredIdentity);
    rpcCalls++;
    assert.equal(url, provider + "/rest/v1/rpc/cookd_put_draft");
    assert.deepEqual(JSON.parse(String(init.body)), {
      p_revision: 3,
      p_recipe_id: null,
      p_base_version: null,
      p_form: form,
    });
    return Response.json(
      { code: "PT409", message: "stale_version" },
      { status: 409 },
    );
  });
  const result = await request("/api/draft", "PUT", { revision: 3, draft });
  assert.equal(result.status, 409);
  assert.match((await result.json()).error, /Chargez la dernière copie/);
  assert.equal(
    (
      await request(
        "/api/draft",
        "PUT",
        { revision: 3, draft },
        "https://other.test",
      )
    ).status,
    403,
  );
  assert.equal(
    (await request("/api/recipes", "POST", { revision: 3, draft })).status,
    422,
  );
  assert.equal(rpcCalls, 1);
});

test("The homepage is public and sign-in establishes the session used to open the recipe book", async (t) => {
  const freshEnv = {
    ...env,
    ASSETS: {
      fetch: async (input: Request) => {
        assert.equal(new URL(input.url).pathname, "/");
        return new Response("Cookd homepage");
      },
    },
  };
  assert.equal(
    await (await handle(new Request(origin + "/"), freshEnv)).text(),
    "Cookd homepage",
  );
  assert.equal(
    (await handle(new Request(origin + "/api/me"), freshEnv)).status,
    401,
  );
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    paths.push(path);
    if (path === "/auth/v1/verify") {
      assert.deepEqual(JSON.parse(String(init.body)), {
        email: identity.email,
        token: "123456",
        type: "email",
      });
      return Response.json({
        access_token: "caller_session",
        refresh_token: "refresh_session",
        expires_in: 3600,
        user: registeredIdentity,
      });
    }
    assert.equal(
      new Headers(init.headers).get("Authorization"),
      "Bearer caller_session",
    );
    if (path === "/auth/v1/user") return Response.json(registeredIdentity);
    if (path === "/rest/v1/rpc/cookd_account") return Response.json(id);
    assert.equal(path, "/rest/v1/rpc/cookd_list_recipes");
    return Response.json([]);
  });
  const signedIn = await handle(
    new Request(origin + "/api/auth/verify-code", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: identity.email, token: "123456" }),
    }),
    freshEnv,
  );
  assert.equal(signedIn.status, 204);
  const cookieJar = new Map<string, string>();
  applyCookies(cookieJar, signedIn);
  assert.equal(cookieJar.size, 3);
  assert.ok(
    signedIn.headers
      .getSetCookie()
      .every((cookie) => cookie.includes("HttpOnly")),
  );
  const headers = { Cookie: [...cookieJar.values()].join("; ") };
  assert.deepEqual(
    await (
      await handle(new Request(origin + "/api/me", { headers }), freshEnv)
    ).json(),
    identity,
  );
  assert.deepEqual(
    await (
      await handle(new Request(origin + "/api/recipes", { headers }), freshEnv)
    ).json(),
    { items: [], nextCursor: null },
  );
  assert.deepEqual(paths, [
    "/auth/v1/verify",
    "/rest/v1/rpc/cookd_account",
    "/auth/v1/user",
    "/rest/v1/rpc/cookd_account",
    "/auth/v1/user",
    "/rest/v1/rpc/cookd_list_recipes",
  ]);
});

test("Unmatched and retired API paths return 404 before checking authentication", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => {
    assert.fail("Unknown routes must not reach Supabase");
  });
  for (const path of [
    "/api",
    "/api/guest",
    "/api/recipes/missing",
    "/api/me/extra",
  ]) {
    assert.equal((await handle(new Request(origin + path), env)).status, 404);
  }
  assert.equal((await request("/api/auth/anonymous", "POST", {})).status, 404);
  assert.equal(upstream.mock.callCount(), 0);
});

test("Anonymous Supabase users cannot access or start a Cookd session", async (t) => {
  const anonymous = { ...registeredIdentity, is_anonymous: true };
  const upstream = t.mock.method(globalThis, "fetch", async (url: string) => {
    const path = new URL(url).pathname;
    if (path === "/auth/v1/user") return Response.json(anonymous);
    assert.ok(path === "/auth/v1/verify" || path === "/auth/v1/token");
    return Response.json({
      access_token: "anonymous_access",
      refresh_token: "anonymous_refresh",
      expires_in: 3600,
      user: anonymous,
    });
  });
  for (const path of ["/api/me", "/api/recipes"]) {
    assert.equal((await request(path, "GET")).status, 401);
  }
  const verified = await request("/api/auth/verify-code", "POST", {
    email: identity.email,
    token: "123456",
  });
  assert.equal(verified.status, 401);
  assert.deepEqual(verified.headers.getSetCookie(), []);

  const refreshed = await handle(
    new Request(origin + "/api/auth/refresh", {
      method: "POST",
      headers: {
        Cookie: `cookd_session=${sessionId}; cookd_refresh_${sessionId}=anonymous_refresh`,
        Origin: origin,
        "Content-Type": "application/json",
      },
      body: "{}",
    }),
    env,
  );
  assert.equal(refreshed.status, 401);
  assert.deepEqual(refreshed.headers.getSetCookie(), []);
  assert.equal(upstream.mock.callCount(), 4);
});

test("The session check distinguishes signed-out visitors from a temporarily unavailable refresh", async (t) => {
  const request = apiClient();
  let refreshStatus = 401;
  t.mock.method(globalThis, "fetch", async (path: string) => {
    if (path === "/api/me")
      return Response.json({ error: "Connectez-vous." }, { status: 401 });
    assert.equal(path, "/api/auth/refresh");
    return Response.json(
      { error: "Service temporairement indisponible." },
      { status: refreshStatus },
    );
  });
  await assert.rejects(
    request("me"),
    (error: unknown) => error instanceof ApiError && error.status === 401,
  );
  refreshStatus = 503;
  await assert.rejects(
    request("me"),
    (error: unknown) => error instanceof ApiError && error.status === 503,
  );
});

test("Connection failures during requests and session refresh have a French message", async (t) => {
  let failingPath = "/api/me";
  t.mock.method(globalThis, "fetch", async (path: string) => {
    if (path === failingPath) throw new TypeError("Failed to fetch");
    return Response.json({ error: "Connectez-vous." }, { status: 401 });
  });
  let expired = false;
  const request = apiClient(id, () => {
    expired = true;
  });
  const isConnectionError = (error: unknown) =>
    error instanceof ApiError &&
    error.status === 0 &&
    error.message === "Impossible de joindre Cookd pour le moment.";

  await assert.rejects(request("me"), isConnectionError);
  failingPath = "/api/auth/refresh";
  await assert.rejects(request("draft"), isConnectionError);
  assert.equal(expired, false);
});

test("Sign-out clears the session and token cookies and reports an unconfirmed provider logout", async (t) => {
  let status = 503;
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "warn", () => {});
  t.mock.method(globalThis, "fetch", async (url: string) =>
    new URL(url).pathname === "/auth/v1/user"
      ? Response.json(registeredIdentity)
      : new Response(null, { status }),
  );
  const failed = await request("/api/auth/sign-out", "POST", {});
  assert.equal(failed.status, 200);
  assert.deepEqual(await failed.json(), { revoked: false });
  assert.equal(
    failed.headers.getSetCookie().filter((value) => value.includes("Max-Age=0"))
      .length,
    3,
  );
  status = 403;
  assert.deepEqual(
    await (await request("/api/auth/sign-out", "POST", {})).json(),
    { revoked: false },
  );
  status = 204;
  assert.equal((await request("/api/auth/sign-out", "POST", {})).status, 204);
});

test("Sign-out from an old account tab leaves the active account signed in", async (t) => {
  const oldAccount = "00000000-0000-4000-8000-000000000003";
  const fetch = t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(new URL(url).pathname, "/auth/v1/user");
    return Response.json(registeredIdentity);
  });
  const draft = await request("/api/draft", "PUT", {}, origin, oldAccount);
  const logout = await request(
    "/api/auth/sign-out",
    "POST",
    {},
    origin,
    oldAccount,
  );
  assert.equal(draft.status, 401);
  assert.equal(logout.status, 401);
  assert.deepEqual(logout.headers.getSetCookie(), []);
  assert.equal(fetch.mock.callCount(), 2);
});

test("Sign-out with an expired token preserves a refreshed session for the active account", async (t) => {
  const oldAccount = "00000000-0000-4000-8000-000000000003";
  const refreshCookie = `cookd_refresh_${sessionId}`;
  const jar = new Map([
    ["cookd_session", `cookd_session=${sessionId}`],
    [refreshCookie, `${refreshCookie}=old_refresh`],
  ]);
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (path === "/auth/v1/token")
      return Response.json({
        access_token: "renewed_access",
        refresh_token: "renewed_refresh",
        expires_in: 3600,
        user: registeredIdentity,
      });
    assert.equal(
      new Headers(init.headers).get("Authorization"),
      "Bearer renewed_access",
    );
    if (path === "/auth/v1/user") return Response.json(registeredIdentity);
    assert.equal(path, "/auth/v1/logout");
    return new Response(null, { status: 204 });
  });

  function signOut(owner: string) {
    return handle(
      new Request(origin + "/api/auth/sign-out", {
        method: "POST",
        headers: {
          Cookie: [...jar.values()].join("; "),
          "Content-Type": "application/json",
          "X-Cookd-Account": owner,
          Origin: origin,
        },
        body: "{}",
      }),
      env,
    );
  }
  const rejected = await signOut(oldAccount);
  assert.equal(rejected.status, 401);
  assert.deepEqual(calls, ["/auth/v1/token"]);
  assert.ok(
    rejected.headers
      .getSetCookie()
      .every((cookie) => !cookie.startsWith("cookd_session=")),
  );
  applyCookies(jar, rejected);
  assert.equal(jar.get(refreshCookie), `${refreshCookie}=renewed_refresh`);
  assert.equal((await signOut(id)).status, 204);
  assert.deepEqual(calls, [
    "/auth/v1/token",
    "/auth/v1/user",
    "/auth/v1/logout",
  ]);
});

test("Retired session cookies cannot open the kitchen or refresh a session", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    assert.fail("Retired cookies must not be sent to the provider");
  });
  const retired = "cookd_access=caller_session; cookd_refresh=refresh_session";
  for (const Cookie of [retired, `cookd_session=${sessionId}; ${retired}`]) {
    const me = await handle(
      new Request(origin + "/api/me", { headers: { Cookie } }),
      env,
    );
    assert.equal(me.status, 401);
    const refresh = await handle(
      new Request(origin + "/api/auth/refresh", {
        method: "POST",
        headers: { Cookie, Origin: origin, "Content-Type": "application/json" },
        body: "{}",
      }),
      env,
    );
    assert.equal(refresh.status, 401);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("Sign-out renews an expired access token for revocation and ignores late refresh cookies", async (t) => {
  const jar = new Map([
    ["cookd_session", `cookd_session=${sessionId}`],
    [`cookd_refresh_${sessionId}`, `cookd_refresh_${sessionId}=old`],
  ]);
  function browser(path: string, body?: Record<string, string>) {
    return handle(
      new Request(origin + "/api/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          Cookie: [...jar.values()].join("; "),
          Origin: origin,
          "Content-Type": "application/json",
        },
        body: body && JSON.stringify(body),
      }),
      env,
    );
  }
  const late = deferred<Response>();
  const started = deferred<void>();
  const session = (name: string) =>
    Response.json({
      access_token: name,
      refresh_token: `${name}_refresh`,
      expires_in: 3600,
      user: registeredIdentity,
    });
  let refreshes = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const auth = new Headers(init.headers).get("Authorization");
    if (path === "/auth/v1/token") {
      assert.deepEqual(JSON.parse(String(init.body)), { refresh_token: "old" });
      if (++refreshes === 1) {
        started.resolve();
        return late.promise;
      }
      return session("revoke_me");
    }
    if (path === "/auth/v1/logout") {
      assert.equal(auth, "Bearer revoke_me");
      assert.equal(new URL(url).search, "?scope=local");
      return new Response(null, { status: 204 });
    }
    if (path === "/auth/v1/verify") return session("new_login");
    assert.equal(auth, "Bearer new_login");
    return Response.json(path === "/auth/v1/user" ? registeredIdentity : id);
  });
  const pending = browser("auth/refresh", {});
  await started.promise;
  const logout = await browser("auth/sign-out", {});
  assert.equal(logout.status, 204);
  applyCookies(jar, logout);
  assert.equal(jar.has("cookd_session"), false);
  late.resolve(session("old_login"));
  const refresh = await pending;
  assert.equal(refresh.status, 204);
  applyCookies(jar, refresh);
  assert.equal((await browser("me")).status, 401);
  assert.equal((await browser("auth/refresh", {})).status, 401);
  assert.equal(refreshes, 2);

  const verified = await browser("auth/verify-code", {
    email: identity.email,
    token: "123456",
  });
  assert.equal(verified.status, 204);
  applyCookies(jar, verified);
  applyCookies(jar, refresh);
  assert.deepEqual(await (await browser("me")).json(), identity);
});

test("Auth distinguishes known invalid sessions and codes from provider failures", async (t) => {
  let code = "bad_jwt";
  let status = 401;
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ code }, { status }),
  );
  assert.equal((await request("/api/me", "GET")).status, 401);
  code = "unexpected_failure";
  assert.equal((await request("/api/me", "GET")).status, 503);
  status = 403;
  code = "otp_expired";
  assert.equal(
    (
      await request("/api/auth/verify-code", "POST", {
        email: identity.email,
        token: "123456",
      })
    ).status,
    401,
  );
  code = "otp_disabled";
  assert.equal(
    (
      await request("/api/auth/verify-code", "POST", {
        email: identity.email,
        token: "123456",
      })
    ).status,
    503,
  );
  status = 429;
  assert.equal((await request("/api/me", "GET")).status, 429);

  status = 422;
  code = "email_address_invalid";
  const rejected = await request("/api/auth/send-code", "POST", {
    email: identity.email,
  });
  assert.equal(rejected.status, 422);
  assert.match((await rejected.json()).error, /autre adresse courriel/);

  code = "email_address_not_authorized";
  const restricted = await request("/api/auth/send-code", "POST", {
    email: identity.email,
  });
  assert.equal(restricted.status, 403);
  assert.match((await restricted.json()).error, /à cette adresse courriel/);
});

test("Concurrent requests share a refresh and sign-out waits for the same lock", async (t) => {
  const original = Object.getOwnPropertyDescriptor(navigator, "locks");
  const locks: string[] = [];
  let queue = Promise.resolve();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (name: string, callback: () => Promise<unknown>) => {
        locks.push(name);
        const next = queue.then(callback);
        queue = next.then(
          () => {},
          () => {},
        );
        return next;
      },
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(navigator, "locks", original);
    else Reflect.deleteProperty(navigator, "locks");
  });
  let refreshed = false;
  let refreshCalls = 0;
  const refreshing = deferred<void>();
  const resume = deferred<void>();
  let signOutCalled = false;
  t.mock.method(globalThis, "fetch", async (path: string) => {
    if (path === "/api/auth/refresh") {
      refreshCalls++;
      refreshing.resolve();
      await resume.promise;
      refreshed = true;
      return new Response(null, { status: 204 });
    }
    if (path === "/api/auth/sign-out") {
      signOutCalled = true;
      assert.ok(refreshed);
      return new Response(null, { status: 204 });
    }
    if (!refreshed) return Response.json({ error: "Expired" }, { status: 401 });
    return Response.json({ ok: true });
  });
  const client = apiClient();
  const reads = Promise.all([client("recipes"), client("ingredients")]);
  await refreshing.promise;
  const logout = client("auth/sign-out", "POST", {});
  assert.equal(signOutCalled, false);
  resume.resolve();
  assert.deepEqual(await reads, [{ ok: true }, { ok: true }]);
  await logout;
  assert.ok(signOutCalled);
  assert.deepEqual(locks, ["cookd-session", "cookd-session"]);
  assert.equal(refreshCalls, 1);
});
