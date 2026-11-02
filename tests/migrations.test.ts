import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { openDB } from "idb";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { KitchenInitializationNotice } from "../src/ui/KitchenInitializationNotice";
import { migrateV4Kitchen } from "../src/domain/migrations";
import {
  fullBackup,
  recipeBackup,
  parseBackup,
  validateKitchen,
} from "../src/domain/backup";
import { emptyKitchen, recipeToForm } from "../src/domain/model";
import { IndexedDBRepository, ConflictError } from "../src/storage/repository";
import { preparationInformation } from "../src/domain/recipeInformation";
import { DATA_VERSION } from "../src/version";
import { fixture, selected, stock } from "./fixtures";

function oldKitchen(): any {
  const kitchen: any = fixture();
  kitchen.schemaVersion = 4;
  kitchen.revision = 7;
  kitchen.pantry = [stock(75)];
  kitchen.selection = [selected()];
  kitchen.checked = ["cheddar-id:g"];
  kitchen.preferences.temperatureDisplay = "F";
  kitchen.preferences.rounding.temperatureIncrement = 25;
  kitchen.draft = {
    form: recipeToForm(kitchen.recipes[0]),
    updatedAt: kitchen.recipes[0].updatedAt,
  };
  for (const recipe of [...kitchen.recipes, kitchen.draft.form]) {
    recipe.cardInstructionStepId = recipe.steps[0].id;
    recipe.steps = recipe.steps.map((step: { id: string; text: string }) => ({
      ...step,
      kind: "text",
    }));
  }
  kitchen.recipes[0].steps = [
    {
      id: "cooking",
      kind: "structured",
      parts: [
        { id: "before", type: "text", text: "  Cuire pendant " },
        { id: "time", type: "duration", value: 20.123456789, unit: "min" },
        { id: "at", type: "text", text: " à " },
        {
          id: "temperature",
          type: "temperature",
          value: 181.123456789,
          unit: "C",
        },
        { id: "after", type: "text", text: ".\nServir.  " },
      ],
    },
  ];
  kitchen.recipes[0].cardInstructionStepId = "cooking";
  kitchen.draft.form.portions = "2,00";
  kitchen.draft.form.steps = [
    {
      id: "draft-cooking",
      kind: "structured",
      parts: [
        { id: "before", type: "text", text: "Attendre " },
        { id: "time", type: "duration", value: "1,", unit: "h" },
        { id: "at", type: "text", text: " à " },
        { id: "temperature", type: "temperature", value: "350.000", unit: "F" },
      ],
    },
  ];
  kitchen.draft.form.cardInstructionStepId = "draft-cooking";
  return kitchen;
}
function oldBackup(kitchen = oldKitchen(), format = "cookd-kitchen") {
  return { format, version: 4, data: kitchen };
}
async function seedOldDatabase(raw: unknown) {
  const name = crypto.randomUUID();
  const db = await openDB(name, 4, {
    upgrade(db) {
      db.createObjectStore("kitchen");
    },
  });
  await db.put("kitchen", raw, "current");
  await db.put("kitchen", "keep unrelated key", "other-key");
  db.close();
  return name;
}

test("v4 migration keeps text, numeric precision, entered units, IDs and unrelated kitchen data", () => {
  const source = oldKitchen();
  const original = structuredClone(source);
  const migrated = validateKitchen(migrateV4Kitchen(source));
  assert.equal(migrated.schemaVersion, DATA_VERSION);
  assert.deepEqual(migrated.recipes[0].steps, [
    {
      id: "cooking",
      text: "  Cuire pendant 20.123456789 min à 181.123456789 °C.\nServir.  ",
    },
  ]);
  assert.deepEqual(migrated.draft!.form.steps, [
    { id: "draft-cooking", text: "Attendre 1, h à 350.000 °F" },
  ]);
  assert.equal(migrated.draft!.form.portions, "2,00");
  assert.deepEqual(migrated.recipes[1].steps, [
    {
      id: source.recipes[1].steps[0].id,
      text: source.recipes[1].steps[0].text,
    },
  ]);
  assert.deepEqual(
    {
      ...migrated,
      schemaVersion: 4,
      recipes: source.recipes,
      draft: source.draft,
    },
    source,
  );
  assert.deepEqual(
    {
      ...migrated.recipes[0],
      steps: source.recipes[0].steps,
      cardInstructionStepId: "cooking",
    },
    source.recipes[0],
  );
  assert.deepEqual(
    {
      ...migrated.draft!.form,
      steps: source.draft.form.steps,
      cardInstructionStepId: "draft-cooking",
    },
    source.draft.form,
  );
  assert.deepEqual(preparationInformation(migrated.recipes[0].steps), {
    minutes: 20.123456789,
    temperature: { value: 181.123456789, unit: "C" },
  });
  assert.doesNotMatch(
    JSON.stringify(migrated),
    /cardInstructionStepId|"parts"|"kind":"text"|"kind":"structured"/,
  );
  assert.deepEqual(source, original);
});

test("v4 migration preserves zero, seconds, hours, literal text, missing fields and raw unfinished drafts", () => {
  const source = oldKitchen();
  source.recipes[0].status = "draft";
  source.selection = [];
  source.recipes[0].steps[0].parts = [
    {
      id: "text",
      type: "text",
      text: "{CookTemp} <script>alert(1)</script>\n",
    },
    { id: "seconds", type: "duration", value: 3.123456789, unit: "s" },
    { id: "space", type: "text", text: " puis " },
    { id: "missing", type: "duration", value: null, unit: "h" },
    { id: "at", type: "text", text: " à " },
    { id: "zero", type: "temperature", value: 0, unit: "F" },
  ];
  source.draft.form.steps[0].parts[1].value = "";
  source.draft.form.steps[0].parts[3].value = "1,";
  const migrated = validateKitchen(migrateV4Kitchen(source));
  assert.equal(
    migrated.recipes[0].steps[0].text,
    "{CookTemp} <script>alert(1)</script>\n3.123456789 s puis [durée à préciser] h à 0 °F",
  );
  assert.equal(
    migrated.draft!.form.steps[0].text,
    "Attendre [durée à préciser] h à 1, °F",
  );
});

test("v4 migration never truncates structured steps longer than the former individual text limit", () => {
  const source = oldKitchen();
  source.recipes[0].steps[0].parts = [
    { id: "first", type: "text", text: "a".repeat(20000) },
    { id: "second", type: "text", text: "b".repeat(20000) },
  ];
  const migrated = validateKitchen(migrateV4Kitchen(source));
  assert.equal(
    migrated.recipes[0].steps[0].text,
    "a".repeat(20000) + "b".repeat(20000),
  );
});

test("v4 kitchen and individual backups migrate on import and export only the current lean format", () => {
  const source = oldBackup();
  const original = JSON.stringify(source);
  const imported = parseBackup(original);
  assert.equal(imported.version, DATA_VERSION);
  assert.equal(imported.data.schemaVersion, DATA_VERSION);
  const current = fullBackup(imported.data);
  assert.deepEqual(parseBackup(JSON.stringify(current)), current);
  assert.doesNotMatch(
    JSON.stringify(current),
    /cardInstructionStepId|"parts"|"kind":"text"|"kind":"structured"/,
  );
  const single = oldKitchen();
  single.recipes = [single.recipes[0]];
  single.draft = null;
  single.pantry = [];
  single.selection = [];
  single.checked = [];
  const recipe = parseBackup(JSON.stringify(oldBackup(single, "cookd-recipe")));
  assert.equal(recipe.format, "cookd-recipe");
  assert.deepEqual(recipe.data.recipes[0], imported.data.recipes[0]);
  assert.deepEqual(
    parseBackup(
      JSON.stringify(recipeBackup(recipe.data, recipe.data.recipes[0])),
    ).data.recipes,
    recipe.data.recipes,
  );
  assert.equal(JSON.stringify(source), original);
});

test("current schemas reject removed fields and mismatched backup versions instead of silently dropping them", () => {
  for (const mutate of [
    (k: any) => {
      k.recipes[0].cardInstructionStepId = null;
    },
    (k: any) => {
      k.recipes[0].steps[0].kind = "text";
    },
    (k: any) => {
      k.recipes[0].steps[0] = { id: "old", kind: "structured", parts: [] };
    },
  ]) {
    const kitchen = fixture();
    mutate(kitchen);
    assert.throws(() => validateKitchen(kitchen), /invalides/);
  }
  const old = oldBackup();
  old.version = DATA_VERSION;
  assert.throws(
    () => parseBackup(JSON.stringify(old)),
    /version non compatible/,
  );
  assert.throws(
    () => parseBackup(JSON.stringify({ ...fullBackup(fixture()), version: 4 })),
    /version non compatible/,
  );
});

test("on-device v4 migration writes once atomically, increments revision and survives reopening", async () => {
  const source = oldKitchen();
  const name = await seedOldDatabase(source);
  let repo = new IndexedDBRepository(name);
  const migrated = await repo.load();
  assert.deepEqual(migrated, {
    ...validateKitchen(migrateV4Kitchen(source)),
    revision: source.revision + 1,
  });
  assert.deepEqual(await repo.readRaw(), migrated);
  assert.equal(repo.initializationNotice, null);
  assert.deepEqual(await repo.load(), migrated);
  await assert.rejects(
    () => repo.commit(migrated, source.revision),
    ConflictError,
  );
  repo.close();
  const db = await openDB(name);
  assert.equal(db.version, DATA_VERSION);
  assert.equal(await db.get("kitchen", "other-key"), "keep unrelated key");
  db.close();
  repo = new IndexedDBRepository(name);
  assert.deepEqual(await repo.load(), migrated);
  repo.close();
});

test("v4 conversion or validation failure atomically replaces the entire kitchen and reports the discard", async () => {
  for (const mutate of [
    (k: any) => {
      k.recipes[0].steps[0].parts[1].unit = "unsupported";
    },
    (k: any) => {
      k.recipes[0].steps[0].parts[1].value = null;
    },
    (k: any) => {
      k.recipes[0].ingredients[0].ingredientId = "missing";
    },
    (k: any) => {
      k.preferences.temperatureDisplay = "entered";
    },
  ]) {
    const source = oldKitchen();
    mutate(source);
    const name = await seedOldDatabase(source);
    const repo = new IndexedDBRepository(name);
    const fresh = await repo.load();
    assert.deepEqual({ ...fresh, revision: 0 }, emptyKitchen());
    assert.ok(fresh.revision > source.revision);
    assert.deepEqual(await repo.readRaw(), fresh);
    assert.match(repo.initializationNotice!, /supprimés.*cuisine vide/);
    const db = await openDB(name);
    assert.equal(await db.get("kitchen", "other-key"), "keep unrelated key");
    db.close();
    assert.deepEqual(await repo.load(), fresh);
    repo.close();
    assert.throws(() => parseBackup(JSON.stringify(oldBackup(source))));
  }
});

test("a failed migration write retains v4 data and can be retried without data loss", async () => {
  const source = oldKitchen();
  const name = await seedOldDatabase(source);
  const repo = new IndexedDBRepository(name);
  await repo.readRaw();
  const originalPut = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function () {
    throw new DOMException("Disque plein", "QuotaExceededError");
  };
  try {
    await assert.rejects(() => repo.load(), /Disque plein/);
    assert.deepEqual(await repo.readRaw(), source);
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
  const migrated = await repo.load();
  assert.equal(migrated.schemaVersion, DATA_VERSION);
  assert.equal(migrated.revision, source.revision + 1);
  assert.deepEqual(await repo.readRaw(), migrated);
  repo.close();
});

test("concurrent loads migrate the current record once", async () => {
  const source = oldKitchen();
  const name = await seedOldDatabase(source);
  const first = new IndexedDBRepository(name);
  const second = new IndexedDBRepository(name);
  const [a, b] = await Promise.all([first.load(), second.load()]);
  assert.deepEqual(a, b);
  assert.equal(a.revision, source.revision + 1);
  assert.deepEqual(await first.readRaw(), a);
  first.close();
  second.close();
});

test("discard notice is committed with the empty kitchen, survives reloads and disappears only after dismissal", async () => {
  const source = oldKitchen();
  source.recipes[0].ingredients[0].ingredientId = "missing";
  const name = await seedOldDatabase(source);
  let repo = new IndexedDBRepository(name);
  const fresh = await repo.load();
  const notice = repo.initializationNotice!;
  const markup = renderToStaticMarkup(
    createElement(KitchenInitializationNotice, { notice, onDismiss: () => {} }),
  );
  assert.match(markup, /role="alert"/);
  for (const text of [
    "cuisine a été remplacée",
    "recettes",
    "brouillons",
    "garde-manger",
    "repas planifiés",
    "supprimés",
    "cuisine vide",
    "Fermer cet avis",
  ])
    assert.ok(markup.includes(text), text);
  repo.close();
  repo = new IndexedDBRepository(name);
  assert.deepEqual(await repo.load(), fresh);
  assert.equal(repo.initializationNotice, notice);
  await repo.dismissInitializationNotice();
  repo.close();
  repo = new IndexedDBRepository(name);
  assert.deepEqual(await repo.load(), fresh);
  assert.equal(repo.initializationNotice, null);
  repo.close();
});

test("quota errors during a discard roll back the kitchen and notice together", async () => {
  const source = oldKitchen();
  source.preferences = null;
  const name = await seedOldDatabase(source);
  const repo = new IndexedDBRepository(name);
  await repo.readRaw();
  const originalPut = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
    if (key === "initialization-notice")
      throw new DOMException("Disque plein", "QuotaExceededError");
    return originalPut.call(this, value, key);
  };
  try {
    await assert.rejects(() => repo.load(), /Disque plein/);
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
  assert.deepEqual(await repo.readRaw(), source);
  assert.equal(repo.initializationNotice, null);
  const db = await openDB(name);
  assert.equal(await db.get("kitchen", "initialization-notice"), undefined);
  db.close();
  const fresh = await repo.load();
  assert.deepEqual({ ...fresh, revision: 0 }, emptyKitchen());
  assert.match(repo.initializationNotice!, /supprimés/);
  repo.close();
});

test("an aborted transaction after the replacement write retains the complete original v4 record", async () => {
  for (const valid of [true, false]) {
    const source = oldKitchen();
    if (!valid) source.preferences = null;
    const name = await seedOldDatabase(source);
    const repo = new IndexedDBRepository(name);
    await repo.readRaw();
    const originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (
      value: unknown,
      key?: IDBValidKey,
    ) {
      const request = originalPut.call(this, value, key);
      if (key === "current")
        request.addEventListener("success", () => this.transaction.abort(), {
          once: true,
        });
      return request;
    };
    try {
      await assert.rejects(() => repo.load());
    } finally {
      IDBObjectStore.prototype.put = originalPut;
    }
    assert.deepEqual(await repo.readRaw(), source);
    assert.equal(repo.initializationNotice, null);
    const result = await repo.load();
    assert.equal(result.schemaVersion, DATA_VERSION);
    assert.equal(result.recipes.length, valid ? source.recipes.length : 0);
    repo.close();
  }
});

test("storage read and transaction-creation failures never trigger the discard policy", async () => {
  const source = oldKitchen();
  source.preferences = null;
  const name = await seedOldDatabase(source);
  const repo = new IndexedDBRepository(name);
  await repo.readRaw();
  const originalGet = IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get = function () {
    throw new DOMException("Lecture bloquée", "UnknownError");
  };
  try {
    await assert.rejects(() => repo.load(), /Lecture bloquée/);
  } finally {
    IDBObjectStore.prototype.get = originalGet;
  }
  assert.deepEqual(await repo.readRaw(), source);
  const originalTransaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function () {
    throw new DOMException("Transaction bloquée", "InvalidStateError");
  };
  try {
    await assert.rejects(() => repo.load(), /Transaction bloquée/);
  } finally {
    IDBDatabase.prototype.transaction = originalTransaction;
  }
  assert.deepEqual(await repo.readRaw(), source);
  assert.equal(repo.initializationNotice, null);
  repo.close();
});

test("a blocked database upgrade keeps the v4 record intact and can be retried", async () => {
  const source = oldKitchen();
  const name = await seedOldDatabase(source);
  const blocker = await openDB(name, 4);
  const blocked = new IndexedDBRepository(name);
  await assert.rejects(() => blocked.load(), /Fermez les autres fenêtres/);
  assert.deepEqual(await blocker.get("kitchen", "current"), source);
  assert.equal(blocked.initializationNotice, null);
  blocked.close();
  blocker.close();
  const retry = new IndexedDBRepository(name);
  assert.equal((await retry.load()).schemaVersion, DATA_VERSION);
  assert.equal(retry.initializationNotice, null);
  retry.close();
});

test("existing valid v5 kitchens are read without rewriting any data", async () => {
  const source = fixture();
  source.revision = 12;
  source.pantry = [stock(75)];
  source.selection = [selected()];
  source.checked = ["cheddar-id:g"];
  source.draft = {
    form: recipeToForm(source.recipes[0]),
    updatedAt: source.recipes[0].updatedAt,
  };
  const name = await seedOldDatabase(source);
  const repo = new IndexedDBRepository(name);
  const originalPut = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function () {
    throw new Error("Unexpected write");
  };
  try {
    assert.deepEqual(await repo.load(), source);
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
  assert.deepEqual(await repo.readRaw(), source);
  assert.equal(repo.initializationNotice, null);
  repo.close();
});

test("invalid v5 and unsupported records are rejected without automatic resets", async () => {
  for (const source of [
    { ...fixture(), preferences: null },
    { ...fixture(), schemaVersion: 999 },
    { ...fixture(), schemaVersion: 3 },
  ]) {
    const name = await seedOldDatabase(source);
    const repo = new IndexedDBRepository(name);
    await assert.rejects(() => repo.load());
    assert.deepEqual(await repo.readRaw(), source);
    assert.equal(repo.initializationNotice, null);
    repo.close();
  }
});

test("invalid v4 imports reject without clearing the current v5 kitchen or mutating the source", async () => {
  const name = crypto.randomUUID();
  const repo = new IndexedDBRepository(name);
  const saved = await repo.commit(fixture(), 0);
  for (const validationFailure of [false, true]) {
    const source = oldBackup();
    if (validationFailure)
      source.data.recipes[0].ingredients[0].ingredientId = "missing";
    else source.data.preferences = null;
    const raw = JSON.stringify(source);
    assert.throws(() => parseBackup(raw));
    assert.equal(JSON.stringify(source), raw);
    assert.deepEqual(await repo.readRaw(), saved);
    assert.equal(repo.initializationNotice, null);
  }
  repo.close();
});
