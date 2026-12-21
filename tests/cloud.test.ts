import assert from "node:assert/strict";
import { test } from "node:test";
import { newForm } from "../src/domain/model";
import { ApiError, cloudClient } from "../src/cloud/client";
import { handle } from "../src/worker";
import type { Env } from "../src/worker/auth";

const origin = "https://cookd.test";
const provider = "https://supabase.test";
const id = "00000000-0000-4000-8000-000000000001";
const identity = { id, email: "cook@example.test" };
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
        Cookie: "cookd_access=caller_session",
        "Content-Type": "application/json",
        "X-Cookd-Account": owner,
        Origin: originHeader,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );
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
    if (target.pathname === "/auth/v1/user") return Response.json(identity);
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
    if (url === provider + "/auth/v1/user") return Response.json(identity);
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
      });
    }
    assert.equal(
      new Headers(init.headers).get("Authorization"),
      "Bearer caller_session",
    );
    if (path === "/auth/v1/user") return Response.json(identity);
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
  const access = signedIn.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith("cookd_access="));
  assert.ok(access?.includes("HttpOnly"));
  const headers = { Cookie: access!.split(";")[0] };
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

test("The session check distinguishes signed-out visitors from a temporarily unavailable refresh", async (t) => {
  const request = cloudClient();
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
