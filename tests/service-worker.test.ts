// Executes the generated production worker with simulated CacheStorage/network.
// This checks the build contract; real browser checks are recorded separately.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

async function harness() {
  const scope = "https://cookd.test/kitchen/";
  const listeners = new Map<string, (event: any) => void>();
  const stores = new Map<string, Map<string, Response>>();
  let networkCalls = 0;
  let skipCount = 0;
  let claimed = false;
  const cacheApi = {
    keys: async () => [...stores.keys()],
    delete: async (key: string) => stores.delete(key),
    open: async (key: string) => {
      if (!stores.has(key)) stores.set(key, new Map());
      const store = stores.get(key)!;
      return {
        addAll: async (urls: string[]) => {
          const responses = await Promise.all(
            urls.map(async (url) => {
              assert.ok(url.startsWith(scope));
              const body = await readFile(
                new URL(`../dist/${url.slice(scope.length)}`, import.meta.url),
              );
              assert.ok(body.length > 0);
              return [url, new Response(body)] as const;
            }),
          );
          for (const [url, response] of responses) store.set(url, response);
        },
        match: async (
          request: string | { url: string },
          options?: { ignoreSearch?: boolean },
        ) => {
          const url = new URL(
            typeof request === "string" ? request : request.url,
          );
          if (options?.ignoreSearch) url.search = "";
          return store.get(url.href)?.clone();
        },
      };
    },
  };
  vm.runInNewContext(
    await readFile(new URL("../dist/sw.js", import.meta.url), "utf8"),
    {
      URL,
      caches: cacheApi,
      fetch: () => {
        networkCalls++;
        throw new Error("Network unavailable");
      },
      self: {
        registration: { scope },
        location: new URL(scope),
        clients: {
          claim: async () => {
            claimed = true;
          },
        },
        skipWaiting: () => {
          skipCount++;
        },
        addEventListener: (type: string, handler: (event: any) => void) =>
          listeners.set(type, handler),
      },
    },
  );
  async function dispatch(type: string, event: Record<string, unknown> = {}) {
    let work = Promise.resolve();
    listeners.get(type)!({
      ...event,
      waitUntil: (promise: Promise<void>) => {
        work = promise;
      },
    });
    await work;
  }
  async function request(path: string, mode = "navigate") {
    let result: Promise<Response> | undefined;
    listeners.get("fetch")!({
      request: { method: "GET", url: new URL(path, scope).href, mode },
      respondWith: (promise: Promise<Response>) => {
        result = promise;
      },
    });
    return result;
  }
  return {
    scope,
    stores,
    dispatch,
    request,
    stats: () => ({ networkCalls, skipCount, claimed }),
  };
}

test("production shell, manifest, icons, CSS and JS are available with network unavailable", async () => {
  const h = await harness();
  await h.dispatch("install");
  const cache = [...h.stores.values()][0];
  const urls = [...cache.keys()];
  assert.ok(urls.some((url) => url.endsWith("manifest.webmanifest")));
  assert.ok(urls.some((url) => url.endsWith("icon-512.png")));
  assert.ok(urls.some((url) => url.endsWith(".js")));
  assert.ok(urls.some((url) => url.endsWith(".css")));
  for (const url of urls) assert.ok((await h.request(url, "cors"))?.ok);
  assert.match(await (await h.request(""))!.text(), /id="root"/);
  assert.match(
    await (await h.request("some/offline/route"))!.text(),
    /id="root"/,
  );
  assert.equal(h.stats().networkCalls, 0);
});

test("offline-ready requires every asset, and updates wait for explicit activation", async () => {
  const h = await harness();
  await h.dispatch("install");
  assert.equal(h.stats().skipCount, 0);
  let ready: boolean | undefined;
  const message = {
    data: { type: "CHECK_CACHE" },
    ports: [
      {
        postMessage: (value: { ready: boolean }) => {
          ready = value.ready;
        },
      },
    ],
  };
  await h.dispatch("message", message);
  assert.equal(ready, true);
  const cache = [...h.stores.values()][0];
  cache.delete([...cache.keys()][0]);
  await h.dispatch("message", message);
  assert.equal(ready, false);
  await h.dispatch("message", { data: { type: "ACTIVATE_UPDATE" } });
  assert.equal(h.stats().skipCount, 1);
});

test("activation removes only obsolete caches belonging to this app scope", async () => {
  const h = await harness();
  h.stores.set(`cookd-assets:${h.scope}:old`, new Map());
  h.stores.set("another-app", new Map());
  h.stores.set("cookd-assets:https://cookd.test/other/:old", new Map());
  await h.dispatch("install");
  await h.dispatch("activate");
  assert.equal(h.stores.has(`cookd-assets:${h.scope}:old`), false);
  assert.equal(h.stores.has("another-app"), true);
  assert.equal(
    h.stores.has("cookd-assets:https://cookd.test/other/:old"),
    true,
  );
  assert.equal(h.stats().claimed, true);
});
