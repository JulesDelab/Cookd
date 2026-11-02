import "fake-indexeddb/auto";
import { openDB } from "idb";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IndexedDBRepository, ConflictError } from "../src/storage/repository";
import {
  fullBackup,
  parseBackup,
  applyImport,
  importChoices,
} from "../src/domain/backup";
import { emptyKitchen, newForm, recipeToForm } from "../src/domain/model";
import { fixture, selected, stock } from "./fixtures";
import { cookingStep } from "../src/domain/instructions";
import { newSession, scalingToForm } from "../src/domain/sessions";
import { shopping } from "../src/domain/shopping";
import { recoverRecipes } from "../src/domain/recovery";
import { DATABASE_NAME, DATA_VERSION } from "../src/version";

test("ingredient defaults, usual package amount and reusable rates persist without changing other kitchen data", async () => {
  const name = crypto.randomUUID();
  let repo = new IndexedDBRepository(name);
  const before = await repo.commit(fixture(), 0),
    next = structuredClone(before);
  next.ingredients[0].defaultUnit = "g";
  next.ingredients[0].packageAmount = 1000;
  next.ingredients[0].conversionRates = [{ from: "cup", to: "g", factor: 125 }];
  const saved = await repo.commit(next, before.revision);
  repo.close();
  repo = new IndexedDBRepository(name);
  assert.deepEqual(await repo.load(), saved);
  assert.deepEqual(
    { ...saved, ingredients: before.ingredients, revision: before.revision },
    before,
  );
  assert.deepEqual(parseBackup(JSON.stringify(fullBackup(saved))).data, saved);
  repo.close();
});

test("raw recovery is read-only and reset replaces only Cookd's current kitchen after a confirmed action", async () => {
  const name = crypto.randomUUID();
  const repo = new IndexedDBRepository(name);
  await repo.load();
  const db = await openDB(name);
  const raw = fixture() as any;
  raw.preferences = null;
  raw.revision = Number.MAX_SAFE_INTEGER;
  raw.recipes.push(null, {
    title: "Recette partiellement lisible",
    steps: ["Conserver 30 min."],
  });
  await db.put("kitchen", raw, "current");
  await db.put("kitchen", "unrelated record", "other-key");
  await assert.rejects(() => repo.load());
  const recovery = recoverRecipes(await repo.readRaw());
  assert.equal(recovery.recipes.length, 3);
  assert.equal(recovery.skipped, 1);
  assert.deepEqual(await repo.readRaw(), raw);
  const fresh = await repo.reset();
  assert.deepEqual({ ...fresh, revision: 0 }, emptyKitchen());
  assert.deepEqual(await repo.load(), fresh);
  assert.equal(await db.get("kitchen", "other-key"), "unrelated record");
  repo.close();
  const reopened = new IndexedDBRepository(name);
  assert.deepEqual(await reopened.load(), fresh);
  reopened.close();
  db.close();
});

test("unreadable storage rejects recovery and reset without pretending to succeed", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "indexedDB")!;
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    get() {
      throw new DOMException("Stockage bloqué", "SecurityError");
    },
  });
  try {
    const repo = new IndexedDBRepository(crypto.randomUUID());
    await assert.rejects(() => repo.load(), /Stockage bloqué/);
    await assert.rejects(() => repo.readRaw(), /Stockage bloqué/);
    await assert.rejects(() => repo.reset(), /Stockage bloqué/);
    repo.close();
  } finally {
    Object.defineProperty(globalThis, "indexedDB", original);
  }
});

test("a failed reset leaves the damaged record intact; a successful reset rejects stale window writes", async () => {
  const repo = new IndexedDBRepository(crypto.randomUUID());
  const saved = await repo.commit(fixture(), 0);
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function () {
    throw new DOMException("Disque plein", "QuotaExceededError");
  };
  try {
    await assert.rejects(() => repo.reset(), /Disque plein/);
    assert.deepEqual(await repo.readRaw(), saved);
  } finally {
    IDBObjectStore.prototype.put = put;
  }
  const reset = await repo.reset();
  await assert.rejects(() => repo.commit(saved, saved.revision), ConflictError);
  assert.deepEqual(await repo.load(), reset);
  repo.close();
});

test("saving all display and measure settings preserves recipes, drafts, sessions, stock and checkmarks", async () => {
  const name = crypto.randomUUID();
  let repo = new IndexedDBRepository(name);
  await repo.load();
  const legacy = fixture() as any;
  legacy.recipes[0].ingredients[0].amount = 1;
  legacy.recipes[0].ingredients[0].unit = "cup";
  legacy.ingredients[0].defaultUnit = "ml";
  legacy.ingredients[0].conversionRates = [];
  legacy.selection = [newSession(legacy.recipes[0], true)];
  legacy.draft = {
    form: recipeToForm(legacy.recipes[0]),
    updatedAt: legacy.recipes[0].updatedAt,
  };
  legacy.draft.form.title = "Travail en cours";
  legacy.pantry = [
    {
      ingredientId: legacy.ingredients[0].id,
      mode: "measured",
      quantities: [{ amount: 100, unit: "ml" }],
    },
  ];
  legacy.checked = [`${legacy.ingredients[0].id}:ml`];
  const db = await openDB(name);
  await db.put("kitchen", legacy, "current");
  db.close();
  const loaded = await repo.load();
  assert.deepEqual(loaded.preferences.measures, {
    cup: 250,
    tbsp: 15,
    tsp: 5,
  });
  assert.equal(shopping(loaded).rows[0].shortage, 150);
  const next = structuredClone(loaded);
  next.preferences.measures = { cup: 240, tbsp: 20, tsp: 6 };
  next.preferences.temperatureDisplay = "F";
  next.preferences.rounding = {
    quantityIncrement: 10,
    temperatureIncrement: 25,
  };
  await repo.commit(next, loaded.revision);
  repo.close();
  repo = new IndexedDBRepository(name);
  const saved = await repo.load();
  assert.deepEqual(saved.preferences, next.preferences);
  assert.deepEqual(
    { ...saved, preferences: loaded.preferences, revision: loaded.revision },
    loaded,
  );
  assert.equal(shopping(saved).rows[0].shortage, 140);
  assert.deepEqual(parseBackup(JSON.stringify(fullBackup(saved))).data, saved);
  repo.close();
});

test("the release clears an old database once and preserves all later writes", async () => {
  const old = await openDB("cookd-kitchen-v3", 1, {
    upgrade(db) {
      db.createObjectStore("kitchen");
    },
  });
  const previous = {
    ...fixture(),
    schemaVersion: 3,
    revision: 7,
    pantry: [stock(75)],
    selection: [selected()],
    checked: ["cheddar-id:g"],
    draft: { form: newForm(), updatedAt: new Date().toISOString() },
  };
  previous.preferences.temperatureDisplay = "F";
  await old.put("kitchen", previous, "current");
  await old.put("kitchen", "obsolete key", "old-key");
  old.close();
  const unrelatedName = crypto.randomUUID();
  const unrelated = await openDB(unrelatedName, 1, {
    upgrade(db) {
      db.createObjectStore("data");
    },
  });
  await unrelated.put("data", "keep", "current");
  let repo = new IndexedDBRepository();
  assert.deepEqual(await repo.load(), emptyKitchen());
  const saved = await repo.commit(fixture(), 0);
  repo.close();
  const db = await openDB(DATABASE_NAME);
  assert.equal(db.version, DATA_VERSION);
  assert.equal(await db.get("kitchen", "old-key"), undefined);
  assert.ok(
    !(await indexedDB.databases()).some((db) => db.name === "cookd-kitchen-v3"),
  );
  assert.equal(await unrelated.get("data", "current"), "keep");
  unrelated.close();
  db.close();
  repo = new IndexedDBRepository();
  assert.deepEqual(await repo.load(), saved);
  repo.close();
  await assert.rejects(() => openDB(DATABASE_NAME, 1), {
    name: "VersionError",
  });
});

test("the release resets an unreadable old payload without needing a legacy parser", async () => {
  const current = await openDB(DATABASE_NAME);
  const saved = await current.get("kitchen", "current");
  current.close();
  const old = await openDB("cookd-kitchen-v3", 1, {
    upgrade(db) {
      db.createObjectStore("kitchen");
    },
  });
  await old.put(
    "kitchen",
    { broken: "not a kitchen", schemaVersion: 999 },
    "current",
  );
  old.close();
  const repo = new IndexedDBRepository();
  assert.deepEqual(await repo.load(), saved);
  assert.ok(
    !(await indexedDB.databases()).some((db) => db.name === "cookd-kitchen-v3"),
  );
  repo.close();
});

test("a blocked retirement reports the error and retry preserves the current kitchen", async () => {
  const current = await openDB(DATABASE_NAME);
  const saved = await current.get("kitchen", "current");
  current.close();
  const old = await openDB("cookd-kitchen-v3", 1);
  const blocked = new IndexedDBRepository();
  await assert.rejects(() => blocked.load(), /Fermez les autres fenêtres/);
  blocked.close();
  old.close();
  const retry = new IndexedDBRepository();
  assert.deepEqual(await retry.load(), saved);
  assert.ok(
    !(await indexedDB.databases()).some((db) => db.name === "cookd-kitchen-v3"),
  );
  retry.close();
});

test("cleanup removes every obsolete Cookd database and preserves the current kitchen and unrelated databases", async () => {
  const current = await openDB(DATABASE_NAME);
  const saved = await current.get("kitchen", "current");
  current.close();
  const obsoleteNames = [
    "cookd",
    "cookd-kitchen-v1",
    "cookd-kitchen-v2",
    "cookd-kitchen-v3",
    "cookd-cache",
  ];
  const unrelatedNames = ["another-app", "my-cookd-kitchen", "cookdish"];
  for (const name of [...obsoleteNames, ...unrelatedNames]) {
    const db = await openDB(name, 1, {
      upgrade(db) {
        db.createObjectStore("data");
      },
    });
    await db.put("data", name, "keep");
    db.close();
  }
  const custom = new IndexedDBRepository(crypto.randomUUID());
  await custom.load();
  assert.ok(
    (await indexedDB.databases()).some((db) => db.name === obsoleteNames[0]),
  );
  custom.close();
  let repo = new IndexedDBRepository();
  assert.deepEqual(await repo.load(), saved);
  repo.close();
  const remaining = new Set((await indexedDB.databases()).map((db) => db.name));
  assert.ok(remaining.has(DATABASE_NAME));
  for (const name of obsoleteNames) assert.ok(!remaining.has(name), name);
  for (const name of unrelatedNames) {
    assert.ok(remaining.has(name), name);
    const db = await openDB(name);
    assert.equal(await db.get("data", "keep"), name);
    db.close();
  }
  repo = new IndexedDBRepository();
  assert.deepEqual(await repo.load(), saved);
  repo.close();
});

test("aligning the database version preserves v4 kitchens already saved in structure 2", async () => {
  const name = crypto.randomUUID();
  const old = await openDB(name, 2, {
    upgrade(db) {
      db.createObjectStore("kitchen");
    },
  });
  const kitchen = fixture();
  kitchen.pantry = [stock(75)];
  kitchen.selection = [selected()];
  kitchen.checked = ["cheddar-id:g"];
  kitchen.draft = { form: newForm(), updatedAt: new Date().toISOString() };
  kitchen.preferences.measures.cup = 240;
  await old.put("kitchen", kitchen, "current");
  await old.put("kitchen", "keep this key", "other-key");
  old.close();
  let repo = new IndexedDBRepository(name);
  assert.deepEqual(await repo.load(), kitchen);
  const saved = await repo.commit(kitchen, kitchen.revision);
  repo.close();
  const db = await openDB(name);
  assert.equal(db.version, DATA_VERSION);
  assert.equal(await db.get("kitchen", "other-key"), "keep this key");
  db.close();
  repo = new IndexedDBRepository(name);
  assert.deepEqual(await repo.load(), saved);
  repo.close();
});

test("app metadata, default database, kitchen and backups agree on the current version", async () => {
  const pkg = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  const lock = JSON.parse(
    readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"),
  );
  assert.equal(Number(pkg.version.split(".")[0]), DATA_VERSION);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[""].version, pkg.version);
  const repo = new IndexedDBRepository();
  const current = await repo.load();
  const saved = await repo.commit(fixture(), current.revision);
  const db = await openDB(DATABASE_NAME);
  assert.equal(db.version, DATA_VERSION);
  assert.equal(saved.schemaVersion, db.version);
  assert.equal(fullBackup(saved).version, db.version);
  assert.equal(
    parseBackup(JSON.stringify(fullBackup(saved))).version,
    db.version,
  );
  db.close();
  repo.close();
});
test("IndexedDB starts empty and persists recipes, ingredients, draft and preferences after reopening", async () => {
  const name = crypto.randomUUID();
  let repo = new IndexedDBRepository(name);
  assert.deepEqual(await repo.load(), emptyKitchen());
  const k = fixture();
  k.draft = { form: newForm(), updatedAt: new Date().toISOString() };
  k.draft.form.title = "Recover me";
  k.preferences.measures.cup = 240;
  await repo.commit(k, 0);
  repo.close();
  repo = new IndexedDBRepository(name);
  const saved = await repo.load();
  assert.equal(saved.recipes.length, 2);
  assert.equal(saved.draft?.form.title, "Recover me");
  assert.equal(saved.preferences.measures.cup, 240);
  assert.equal(saved.revision, 1);
  repo.close();
});
test("invalid import fails without changing any existing record", async () => {
  const repo = new IndexedDBRepository(crypto.randomUUID());
  const original = await repo.commit(fixture(), 0);
  const bad = structuredClone(original);
  bad.recipes[0].ingredients[0].ingredientId = "broken";
  await assert.rejects(() => repo.commit(bad, original.revision));
  assert.deepEqual(await repo.load(), original);
  repo.close();
});
test("full replacement import and recipe merge are atomic, versioned commits", async () => {
  const repo = new IndexedDBRepository(crypto.randomUUID());
  const current = await repo.load();
  const b = parseBackup(JSON.stringify(fullBackup(fixture())));
  const merged = applyImport(
    current,
    b,
    "merge",
    importChoices(current, b.data),
    "keep",
  );
  const first = await repo.commit(merged, 0);
  assert.equal(first.recipes.length, 2);
  assert.equal(
    first.recipes[0].ingredients[0].ingredientId,
    first.ingredients[0].id,
  );
  const restored = applyImport(first, b, "replace", {}, "keep");
  await repo.commit(restored, 1);
  assert.equal((await repo.load()).revision, 2);
  repo.close();
});
test("two windows cannot silently overwrite each other", async () => {
  const name = crypto.randomUUID();
  const a = new IndexedDBRepository(name),
    b = new IndexedDBRepository(name);
  const stale = await b.load();
  await a.commit(fixture(), 0);
  await assert.rejects(() => b.commit(stale, 0), ConflictError);
  assert.equal((await a.load()).recipes.length, 2);
  a.close();
  b.close();
});

test("current structured data and unfinished session controls survive reopening without stock changes", async () => {
  const name = crypto.randomUUID(),
    repo = new IndexedDBRepository(name),
    k = fixture();
  k.draft = { form: newForm(), updatedAt: new Date().toISOString() };
  k.draft.form.steps = [cookingStep()];
  k.draft.form.cardInstructionStepId = k.draft.form.steps[0].id;
  k.selection = [newSession(k.recipes[0], true)];
  k.selection[0].inputDraft = {
    ...scalingToForm(k.selection[0].scaling),
    portions: "unfinished",
  };
  k.pantry = [
    {
      ingredientId: k.ingredients[0].id,
      mode: "availability",
      availability: "low",
    },
  ];
  k.preferences.temperatureDisplay = "C";
  const saved = await repo.commit(k, 0);
  repo.close();
  const reopened = new IndexedDBRepository(name);
  assert.deepEqual(await reopened.load(), saved);
  reopened.close();
});

test("invalid stored payloads fail safely without being reset or overwritten", async () => {
  const name = crypto.randomUUID(),
    repo = new IndexedDBRepository(name);
  await repo.load();
  const db = await openDB(name),
    bad = { schemaVersion: 99, recipes: ["keep this data"] };
  await db.put("kitchen", bad, "current");
  await assert.rejects(() => repo.load(), /invalides/);
  await assert.rejects(() => repo.commit(emptyKitchen(), 0), /invalides/);
  assert.deepEqual(await db.get("kitchen", "current"), bad);
  db.close();
  repo.close();
});
