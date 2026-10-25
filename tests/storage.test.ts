import "fake-indexeddb/auto";
import { openDB } from "idb";
import test from "node:test";
import assert from "node:assert/strict";
import { IndexedDBRepository, ConflictError } from "../src/storage/repository";
import {
  fullBackup,
  parseBackup,
  applyImport,
  importChoices,
} from "../src/domain/backup";
import { emptyKitchen, newForm } from "../src/domain/model";
import { fixture } from "./fixtures";
import { cookingStep } from "../src/domain/instructions";
import { newSession, scalingToForm } from "../src/domain/sessions";
import { roundingFor } from "../src/domain/display";

test("legacy stored kitchens retain their data and persist display preferences without a reset", async () => {
  const name = crypto.randomUUID();
  let repo = new IndexedDBRepository(name);
  await repo.load();
  const legacy = fixture() as any;
  delete legacy.preferences.rounding;
  legacy.preferences.temperatureDisplay = "entered";
  legacy.draft = { form: newForm(), updatedAt: new Date().toISOString() };
  legacy.checked = ["cheddar-id:g"];
  const db = await openDB(name);
  await db.put("kitchen", legacy, "current");
  db.close();
  repo.close();
  repo = new IndexedDBRepository(name);
  const loaded = await repo.load();
  assert.deepEqual(loaded.recipes, legacy.recipes);
  assert.deepEqual(loaded.draft, legacy.draft);
  assert.equal(loaded.preferences.temperatureDisplay, "C");
  assert.deepEqual(roundingFor(loaded.preferences), {
    quantityIncrement: 5,
    temperatureIncrement: 5,
  });
  const next = structuredClone(loaded);
  next.preferences.rounding = {
    quantityIncrement: 25,
    temperatureIncrement: 10,
  };
  next.preferences.temperatureDisplay = "F";
  await repo.commit(next, loaded.revision);
  repo.close();
  repo = new IndexedDBRepository(name);
  const saved = await repo.load();
  assert.deepEqual(saved.preferences, next.preferences);
  assert.deepEqual(
    { ...saved, preferences: loaded.preferences, revision: loaded.revision },
    loaded,
  );
  repo.close();
});
test("IndexedDB starts empty and persists recipes, aliases, draft and preferences after reopening", async () => {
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
  const db = await openDB(name, 1),
    bad = { schemaVersion: 99, recipes: ["keep this data"] };
  await db.put("kitchen", bad, "current");
  await assert.rejects(() => repo.load(), /invalides/);
  await assert.rejects(() => repo.commit(emptyKitchen(), 0), /invalides/);
  assert.deepEqual(await db.get("kitchen", "current"), bad);
  db.close();
  repo.close();
});
