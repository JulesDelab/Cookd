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
import { fixture } from "./fixtures";
import { newSession, scalingToForm } from "../src/domain/sessions";
import { shopping } from "../src/domain/shopping";
import { recoverRecipes } from "../src/domain/recovery";
import { DATABASE_NAME, DATABASE_VERSION, DATA_VERSION } from "../src/version";

test("ingredient defaults, usual package amount and reusable rates persist without changing other kitchen data", async () => {
  const name = crypto.randomUUID();
  let repo = new IndexedDBRepository(name);
  const before = await repo.replaceKitchen(fixture(), 0),
    next = structuredClone(before);
  next.ingredients[0].defaultUnit = "g";
  next.ingredients[0].packageAmount = 1000;
  next.ingredients[0].conversionRates = [{ from: "cup", to: "g", factor: 125 }];
  const saved = await repo.replaceKitchen(next, before.revision);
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

test("raw recovery reads damaged current records without writing; reset restores the current format", async () => {
  const name = crypto.randomUUID(),
    repo = new IndexedDBRepository(name);
  await repo.replaceKitchen(fixture(), 0);
  const db = await openDB(name);
  await db.put("preferences", null, "current");
  await db.put("metadata", Number.MAX_SAFE_INTEGER, "revision");
  await db.put("recipes", null, "broken");
  await db.put(
    "recipes",
    {
      title: "Recette partiellement lisible",
      steps: [{ id: "partial-step", text: "Conserver 30 min." }],
    },
    "partial",
  );
  await assert.rejects(() => repo.load());
  const raw = await repo.readRaw();
  const recovery = recoverRecipes(raw);
  assert.equal(recovery.recipes.length, 3);
  assert.equal(recovery.skipped, 1);
  assert.deepEqual(await repo.readRaw(), raw);
  const fresh = await repo.reset();
  assert.deepEqual({ ...fresh, revision: 0 }, emptyKitchen());
  assert.deepEqual(await repo.load(), fresh);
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
  const saved = await repo.replaceKitchen(fixture(), 0);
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
  await assert.rejects(
    () => repo.replaceKitchen(saved, saved.revision),
    ConflictError,
  );
  assert.deepEqual(await repo.load(), reset);
  repo.close();
});

test("saving all display and measure settings preserves recipes, drafts, sessions, stock and checkmarks", async () => {
  const name = crypto.randomUUID();
  let repo = new IndexedDBRepository(name);
  await repo.readRaw();
  const source = fixture() as any;
  source.recipes[0].ingredients[0].amount = 1;
  source.recipes[0].ingredients[0].unit = "cup";
  source.ingredients[0].defaultUnit = "ml";
  source.ingredients[0].conversionRates = [];
  source.selection = [newSession(source.recipes[0], true)];
  source.draft = {
    form: recipeToForm(source.recipes[0]),
    updatedAt: source.recipes[0].updatedAt,
  };
  source.draft.form.title = "Travail en cours";
  source.pantry = [
    {
      ingredientId: source.ingredients[0].id,
      mode: "measured",
      quantities: [{ amount: 100, unit: "ml" }],
    },
  ];
  source.checked = [`${source.ingredients[0].id}:ml`];
  const loaded = await repo.replaceKitchen(source, 0);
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
  await repo.replaceKitchen(next, loaded.revision);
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
  const saved = await repo.replaceKitchen(fixture(), current.revision);
  const db = await openDB(DATABASE_NAME);
  assert.equal(db.version, DATABASE_VERSION);
  assert.equal(saved.schemaVersion, DATA_VERSION);
  assert.equal(fullBackup(saved).version, DATA_VERSION);
  assert.equal(
    parseBackup(JSON.stringify(fullBackup(saved))).version,
    DATA_VERSION,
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
  await repo.replaceKitchen(k, 0);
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
  const original = await repo.replaceKitchen(fixture(), 0);
  const bad = structuredClone(original);
  bad.recipes[0].ingredients[0].ingredientId = "broken";
  await assert.rejects(() => repo.replaceKitchen(bad, original.revision));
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
  const first = await repo.replaceKitchen(merged, 0);
  assert.equal(first.recipes.length, 2);
  assert.equal(
    first.recipes[0].ingredients[0].ingredientId,
    first.ingredients[0].id,
  );
  const restored = applyImport(first, b, "replace", {}, "keep");
  await repo.replaceKitchen(restored, 1);
  assert.equal((await repo.load()).revision, 2);
  repo.close();
});
test("two windows cannot silently overwrite each other", async () => {
  const name = crypto.randomUUID();
  const a = new IndexedDBRepository(name),
    b = new IndexedDBRepository(name);
  const stale = await b.load();
  await a.replaceKitchen(fixture(), 0);
  await assert.rejects(() => b.replaceKitchen(stale, 0), ConflictError);
  assert.equal((await a.load()).recipes.length, 2);
  a.close();
  b.close();
});

test("current preparation text and unfinished session controls survive reopening without stock changes", async () => {
  const name = crypto.randomUUID(),
    repo = new IndexedDBRepository(name),
    k = fixture();
  k.draft = { form: newForm(), updatedAt: new Date().toISOString() };
  k.draft.form.steps = [{ id: "draft-step", text: "Cuire 20min à 180C." }];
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
  const saved = await repo.replaceKitchen(k, 0);
  repo.close();
  const reopened = new IndexedDBRepository(name);
  assert.deepEqual(await reopened.load(), saved);
  reopened.close();
});

test("invalid current data fails without automatic initialization or overwrite", async () => {
  const name = crypto.randomUUID(),
    repo = new IndexedDBRepository(name);
  await repo.readRaw();
  const db = await openDB(name);
  await db.put("metadata", 99, "schemaVersion");
  const before = await repo.readRaw();
  await assert.rejects(() => repo.load(), /invalides/);
  await assert.rejects(
    () => repo.replaceKitchen(emptyKitchen(), 0),
    /invalides/,
  );
  assert.deepEqual(await repo.readRaw(), before);
  db.close();
  repo.close();
});
