import "fake-indexeddb/auto";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { openDB } from "idb";
import { IndexedDBRepository, ConflictError } from "../src/storage/repository";
import { changesBetween } from "../src/storage/changes";
import { kitchenSchema } from "../src/domain/schema";
import { validateKitchen } from "../src/domain/validation";
import {
  fullBackup,
  readBackup,
  parseBackup,
  applyImport,
  importChoices,
} from "../src/domain/backup";
import { recoverRecipes } from "../src/domain/recovery";
import { recipeToForm, newForm, emptyKitchen } from "../src/domain/model";
import { DATABASE_VERSION, DATA_VERSION } from "../src/version";
import { fixture, stock, selected } from "./fixtures";

test("large UTF-8 kitchen exports restore via the file reader and survive reopening", async () => {
  const source = fixture();
  const text = "é".repeat(20000);
  for (const recipe of source.recipes) {
    recipe.steps = Array.from({ length: 500 }, (_, i) => ({
      id: String(i),
      text,
    }));
  }
  const json = JSON.stringify(fullBackup(source), null, 2);
  const file = new Blob([json], { type: "application/json" });
  assert.ok(json.length > 20_000_000 && file.size > json.length);
  const backup = await readBackup(file);
  const name = crypto.randomUUID();
  const repo = new IndexedDBRepository(name);
  const current = await repo.load();
  const restored = applyImport(current, backup, "replace", {}, "keep");
  await repo.replaceKitchen(restored, current.revision);
  repo.close();
  const reopened = new IndexedDBRepository(name);
  assert.deepEqual((await reopened.load()).recipes, source.recipes);
  reopened.close();
});

test("checked groceries survive unrelated edits, only changed or removed rows reset", async () => {
  const k = fixture();
  const [a, b] = k.recipes;
  k.ingredients.push({
    ...k.ingredients[0],
    name: "Lait",
    id: "milk",
    defaultUnit: "ml",
  });
  b.ingredients[0] = {
    ...b.ingredients[0],
    ingredientId: "milk",
    amount: 1,
    unit: "cup",
  };
  k.selection = [selected()];
  k.checked = ["cheddar-id:g"];
  const repo = new IndexedDBRepository(crypto.randomUUID());
  let saved = await repo.replaceKitchen(k, 0);
  const extra = selected(b.id, 4);
  saved = await repo.commitChanges(
    { selection: { put: [{ ...extra, includedInShopping: false }] } },
    saved.revision,
  );
  saved = await repo.commitChanges(
    { recipes: { put: [{ ...a, notes: "Updated" }] } },
    saved.revision,
  );
  saved = await repo.commitChanges(
    { pantry: { put: [stock(5, "ml", "milk")] } },
    saved.revision,
  );
  saved = await repo.commitChanges(
    { selection: { put: [extra] } },
    saved.revision,
  );
  assert.deepEqual(saved.checked, ["cheddar-id:g"]);
  saved = await repo.commitChanges(
    { checked: ["cheddar-id:g", "milk:ml"] },
    saved.revision,
  );
  saved = await repo.commitChanges(
    { pantry: { put: [stock(50)] } },
    saved.revision,
  );
  assert.deepEqual((await repo.load()).checked, ["milk:ml"]);
  saved = await repo.commitChanges(
    { checked: ["cheddar-id:g", "milk:ml"] },
    saved.revision,
  );
  saved = await repo.commitChanges(
    {
      preferences: {
        ...saved.preferences,
        measures: { ...saved.preferences.measures, cup: 240 },
      },
    },
    saved.revision,
  );
  assert.deepEqual(saved.checked, ["cheddar-id:g"]);
  saved = await repo.commitChanges(
    { recipes: { remove: [b.id] }, selection: { remove: [b.id] } },
    saved.revision,
  );
  assert.deepEqual(saved.checked, ["cheddar-id:g"]);
  saved = await repo.commitChanges(
    { selection: { remove: [a.id] } },
    saved.revision,
  );
  assert.deepEqual((await repo.load()).checked, []);
  repo.close();
});

test("a raw fraction survives draft saves, reload and backup without overwriting the recipe", async () => {
  const k = fixture();
  const form = recipeToForm(k.recipes[0]);
  form.ingredients[0].amount = "1 1/";
  form.portions = "1,";
  const repo = new IndexedDBRepository(crypto.randomUUID());
  const saved = await repo.replaceKitchen(k, 0);
  await repo.commitChanges(
    { draft: { form, updatedAt: k.recipes[0].updatedAt } },
    saved.revision,
  );
  const loaded = await repo.load();
  assert.deepEqual(loaded.draft?.form, form);
  assert.deepEqual(
    parseBackup(JSON.stringify(fullBackup(loaded))).data.draft?.form,
    form,
  );
  assert.deepEqual(loaded.recipes, k.recipes);
  repo.close();
});

test("fresh initialization creates only current stores and subsequent loads perform no writes", async () => {
  const name = crypto.randomUUID(),
    repo = new IndexedDBRepository(name);
  assert.deepEqual(await repo.load(), emptyKitchen());
  const source = fixture();
  source.recipes.reverse();
  source.pantry = [stock(12)];
  source.selection = [selected()];
  source.checked = ["cheddar-id:g"];
  source.draft = {
    form: recipeToForm(source.recipes[0]),
    updatedAt: source.recipes[0].updatedAt,
  };
  source.draft.form.portions = "2,";
  source.draft.form.ingredients[0].amount = "0,00";
  const saved = await repo.replaceKitchen(source, 0);
  const db = await openDB(name);
  assert.equal(db.version, DATABASE_VERSION);
  assert.equal(db.objectStoreNames.contains("kitchen"), false);
  assert.deepEqual(
    await db.get("metadata", "recipes:order"),
    source.recipes.map((r) => r.id),
  );
  db.close();
  const guard = mock.method(IDBObjectStore.prototype, "put", () => {
    throw new Error("unexpected rewrite");
  });
  try {
    assert.deepEqual(await repo.load(), saved);
  } finally {
    guard.mock.restore();
  }
  repo.close();
  const reopened = new IndexedDBRepository(name);
  assert.deepEqual(await reopened.load(), saved);
  reopened.close();
});

test("initialization quota failures and transaction aborts leave no partial database", async () => {
  for (const failure of ["quota", "abort"] as const) {
    const name = crypto.randomUUID();
    const original = IDBObjectStore.prototype.put;
    const guard = mock.method(
      IDBObjectStore.prototype,
      "put",
      function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
        if (failure === "quota" && this.name === "draft")
          throw new DOMException("full", "QuotaExceededError");
        const request = original.call(this, value, key);
        if (failure === "abort" && this.name === "metadata" && key === "layout")
          request.addEventListener("success", () => this.transaction.abort(), {
            once: true,
          });
        return request;
      },
    );
    const repo = new IndexedDBRepository(name);
    try {
      await assert.rejects(() => repo.load());
    } finally {
      guard.mock.restore();
      repo.close();
    }
    assert.equal(
      (await indexedDB.databases()).some((db) => db.name === name),
      false,
    );
    const retry = new IndexedDBRepository(name);
    assert.deepEqual(await retry.load(), emptyKitchen());
    retry.close();
  }
});

test("unsupported database structures remain untouched until an explicit manual reset", async () => {
  for (const version of [4, 5, DATABASE_VERSION, DATABASE_VERSION + 1]) {
    const name = crypto.randomUUID();
    const old = await openDB(name, version, {
      upgrade(db) {
        db.createObjectStore("old-data");
      },
    });
    const source = { recipes: ["preserve this data"] };
    await old.put("old-data", source, "saved");
    old.close();
    const repo = new IndexedDBRepository(name);
    await assert.rejects(() => repo.load(), /format.*compatible/i);
    const untouched = await openDB(name);
    assert.equal(untouched.version, version);
    assert.deepEqual([...untouched.objectStoreNames], ["old-data"]);
    assert.deepEqual(await untouched.get("old-data", "saved"), source);
    untouched.close();
    const fresh = await repo.reset();
    assert.deepEqual({ ...fresh, revision: 0 }, emptyKitchen());
    assert.deepEqual(await repo.load(), fresh);
    repo.close();
  }
});

test("old backup versions are rejected without conversion or changing the current kitchen", async () => {
  const repo = new IndexedDBRepository(crypto.randomUUID());
  const saved = await repo.replaceKitchen(fixture(), 0);
  for (const version of [1, 2, 3, 4, 6, 999]) {
    const source = JSON.stringify({
      ...fullBackup(saved),
      version,
      data: { ...saved, schemaVersion: version },
    });
    assert.throws(() => parseBackup(source), /version non compatible/);
    assert.deepEqual(await repo.readRaw(), saved);
  }
  assert.throws(
    () =>
      parseBackup(
        JSON.stringify({
          ...fullBackup(saved),
          data: { ...saved, schemaVersion: 4 },
        }),
      ),
    /version non compatible/,
  );
  repo.close();
});

test("opening Cookd does not enumerate or delete other databases", async () => {
  const names = ["cookd", "cookd-kitchen-v3", "cookd-cache", "another-app"];
  for (const name of names) {
    const db = await openDB(name, 1, {
      upgrade(db) {
        db.createObjectStore("data");
      },
    });
    await db.put("data", name, "saved");
    db.close();
  }
  const guard = mock.method(indexedDB, "databases", () => {
    throw new Error("database enumeration is unnecessary");
  });
  const repo = new IndexedDBRepository();
  try {
    assert.deepEqual(await repo.load(), emptyKitchen());
  } finally {
    guard.mock.restore();
    repo.close();
  }
  for (const name of names) {
    const db = await openDB(name);
    assert.equal(await db.get("data", "saved"), name);
    db.close();
  }
});

test("a 1,000-recipe draft save reads/writes only draft and revision, without cloning or validating the kitchen", async () => {
  const source = fixture();
  source.recipes = Array.from({ length: 1000 }, (_, i) => ({
    ...source.recipes[0],
    id: `recipe-${i}`,
  }));
  const repo = new IndexedDBRepository(crypto.randomUUID());
  const before = await repo.replaceKitchen(source, 0);
  const draft = {
    form: recipeToForm(before.recipes[0]),
    updatedAt: before.recipes[0].updatedAt,
  };
  draft.form.title = "edited";
  const operations: string[] = [];
  const guards: { mock: { restore(): void } }[] = [];
  for (const method of [
    "get",
    "getAll",
    "getAllKeys",
    "put",
    "delete",
    "clear",
    "count",
  ] as const) {
    const original = IDBObjectStore.prototype[method];
    guards.push(
      mock.method(
        IDBObjectStore.prototype,
        method,
        function (this: IDBObjectStore, ...args: unknown[]) {
          operations.push(
            `${this.name}.${method}:${method === "put" ? args[1] : args[0]}`,
          );
          return Reflect.apply(original, this, args);
        },
      ),
    );
  }
  const clone = structuredClone;
  guards.push(
    mock.method(
      globalThis,
      "structuredClone",
      (value: unknown, options?: StructuredSerializeOptions) => {
        if (value && typeof value === "object" && "recipes" in value)
          throw new Error("whole kitchen clone");
        return clone(value, options);
      },
    ),
  );
  guards.push(
    mock.method(kitchenSchema, "safeParse", () => {
      throw new Error("whole kitchen validation");
    }),
  );
  // Guard against hidden per-recipe validation or dependency-index rebuilding.
  for (const recipe of before.recipes.slice(1))
    Object.defineProperty(recipe, "steps", {
      configurable: true,
      get() {
        throw new Error("unrelated recipe inspected");
      },
    });
  let saved;
  try {
    saved = await repo.commitChanges({ draft }, before.revision);
    assert.deepEqual(operations, [
      "metadata.get:revision",
      "draft.put:current",
      "metadata.put:revision",
    ]);
    for (const name of [
      "recipes",
      "ingredients",
      "selection",
      "pantry",
      "checked",
      "preferences",
    ] as const)
      assert.equal(saved[name], before[name]);
    assert.equal(saved.recipes[999], before.recipes[999]);
  } finally {
    for (const guard of guards) guard.mock.restore();
    for (const recipe of before.recipes.slice(1))
      Object.defineProperty(recipe, "steps", {
        configurable: true,
        value: source.recipes[0].steps,
        writable: true,
      });
  }
  const writes: string[] = [],
    original = IDBObjectStore.prototype.put;
  const guard = mock.method(
    IDBObjectStore.prototype,
    "put",
    function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      writes.push(`${this.name}:${key}`);
      return original.call(this, value, key);
    },
  );
  try {
    const recipe = { ...saved!.recipes[0], title: "saved" };
    const result = await repo.commitChanges(
      { recipes: { put: [recipe] }, draft: null, checked: [] },
      saved!.revision,
    );
    assert.deepEqual(writes, [
      "recipes:recipe-0",
      "draft:current",
      "checked:current",
      "metadata:revision",
    ]);
    assert.equal(result.recipes[1], before.recipes[1]);
  } finally {
    guard.mock.restore();
    repo.close();
  }
});
test("failed record batches roll back recipes, draft and revision and do not poison later retries", async () => {
  const repo = new IndexedDBRepository(crypto.randomUUID());
  const source = fixture();
  source.draft = {
    form: recipeToForm(source.recipes[0]),
    updatedAt: source.recipes[0].updatedAt,
  };
  const before = await repo.replaceKitchen(source, 0);
  const changes = {
    recipes: { put: [{ ...before.recipes[0], title: "changed" }] },
    draft: null,
    checked: [],
  };
  const original = IDBObjectStore.prototype.put;
  const guard = mock.method(
    IDBObjectStore.prototype,
    "put",
    function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (this.name === "metadata" && key === "revision")
        throw new DOMException("full", "QuotaExceededError");
      return original.call(this, value, key);
    },
  );
  try {
    await assert.rejects(() => repo.commitChanges(changes, before.revision));
  } finally {
    guard.mock.restore();
  }
  assert.deepEqual(await repo.readRaw(), before);
  const saved = await repo.commitChanges(changes, before.revision);
  assert.equal(saved.draft, null);
  assert.equal(saved.recipes[0].title, "changed");
  assert.equal(saved.revision, before.revision + 1);
  repo.close();
});
test("record validation rejects missing dependencies, duplicate IDs, invalid orders and incomplete planned recipes", async () => {
  const repo = new IndexedDBRepository(crypto.randomUUID()),
    source = fixture();
  source.selection = [selected()];
  const before = await repo.replaceKitchen(source, 0);
  const ingredient = before.ingredients[0],
    recipe = before.recipes[0];
  const invalid = [
    { ingredients: { remove: [ingredient.id] } },
    { recipes: { remove: [recipe.id] } },
    { recipes: { put: [{ ...recipe, status: "draft" as const }] } },
    { recipes: { put: [recipe, recipe] } },
    { recipes: { order: [recipe.id, recipe.id] } },
    { checked: ["same", "same"] },
    {
      draft: {
        form: {
          ...newForm(),
          ingredients: [
            { ...newForm().ingredients[0], ingredientId: "missing" },
          ],
        },
        updatedAt: recipe.updatedAt,
      },
    },
    {
      recipes: {
        put: [
          {
            ...recipe,
            ingredients: recipe.ingredients.map((line) => ({
              ...line,
              kind: "taste" as const,
            })),
          },
        ],
      },
    },
  ];
  for (const changes of invalid) {
    await assert.rejects(() => repo.commitChanges(changes, before.revision));
    assert.deepEqual(await repo.readRaw(), before);
  }
  const saved = await repo.commitChanges(
    {
      recipes: { remove: [recipe.id] },
      selection: { remove: [recipe.id] },
      checked: [],
    },
    before.revision,
  );
  assert.equal(
    saved.recipes.some((value) => value.id === recipe.id),
    false,
  );
  assert.equal(saved.selection.length, 0);
  repo.close();
});
test("dependency indexes update after record changes and removed references no longer block deletion", async () => {
  const repo = new IndexedDBRepository(crypto.randomUUID());
  const source = fixture();
  source.recipes = source.recipes.map((recipe) => ({
    ...recipe,
    status: "draft",
  }));
  let saved = await repo.replaceKitchen(source, 0);
  saved = await repo.commitChanges(
    {
      recipes: {
        put: saved.recipes.map((recipe) => ({ ...recipe, ingredients: [] })),
      },
    },
    saved.revision,
  );
  saved = await repo.commitChanges(
    { ingredients: { remove: [source.ingredients[0].id] } },
    saved.revision,
  );
  assert.equal(saved.ingredients.length, 0);
  assert.deepEqual(await repo.load(), saved);
  repo.close();
});
test("two windows conflict even when they change different records; reset also rejects stale writes", async () => {
  const name = crypto.randomUUID(),
    a = new IndexedDBRepository(name),
    b = new IndexedDBRepository(name);
  const first = await a.replaceKitchen(fixture(), 0),
    stale = await b.load();
  await a.commitChanges(
    { preferences: { ...first.preferences, subtractPantry: false } },
    first.revision,
  );
  await assert.rejects(
    () =>
      b.commitChanges(
        { draft: { form: newForm(), updatedAt: first.recipes[0].updatedAt } },
        stale.revision,
      ),
    ConflictError,
  );
  const latest = await b.load();
  await a.reset();
  await assert.rejects(
    () => b.commitChanges({ checked: ["stale"] }, latest.revision),
    ConflictError,
  );
  a.close();
  b.close();
});
test("damaged split records and missing metadata fail safely while raw recovery remains available", async () => {
  for (const damage of ["record", "marker", "order", "singleton"] as const) {
    const name = crypto.randomUUID(),
      repo = new IndexedDBRepository(name);
    const before = await repo.replaceKitchen(fixture(), 0);
    const db = await openDB(name);
    if (damage === "record")
      await db.put(
        "recipes",
        { ...before.recipes[0], portions: "bad" },
        before.recipes[0].id,
      );
    if (damage === "marker") await db.delete("metadata", "layout");
    if (damage === "order") await db.delete("metadata", "recipes:order");
    if (damage === "singleton") await db.delete("preferences", "current");
    const raw = await repo.readRaw();
    await assert.rejects(() => repo.load());
    assert.deepEqual(await repo.readRaw(), raw);
    assert.equal(recoverRecipes(raw).recipes.length, 2);
    const fresh = await repo.reset();
    assert.deepEqual({ ...fresh, revision: 0 }, emptyKitchen());
    assert.equal(await db.count("recipes"), 0);
    db.close();
    repo.close();
  }
});
test("merge writes preserve local state and full replacement/backup round trips keep version 5", async () => {
  const repo = new IndexedDBRepository(crypto.randomUUID()),
    source = fixture();
  source.draft = { form: newForm(), updatedAt: source.recipes[0].updatedAt };
  source.pantry = [stock(12)];
  source.selection = [selected()];
  source.checked = ["cheddar-id:g"];
  const before = await repo.replaceKitchen(source, 0);
  const incoming = parseBackup(JSON.stringify(fullBackup(fixture())));
  const merged = applyImport(
    before,
    incoming,
    "merge",
    importChoices(before, incoming.data),
    "copy",
    before.revision,
  );
  const saved = await repo.commitChanges(
    changesBetween(before, merged),
    before.revision,
  );
  assert.deepEqual(saved, {
    ...validateKitchen(merged),
    revision: before.revision + 1,
  });
  assert.equal(saved.pantry, before.pantry);
  assert.equal(saved.draft, before.draft);
  assert.equal(fullBackup(saved).version, DATA_VERSION);
  assert.deepEqual(parseBackup(JSON.stringify(fullBackup(saved))).data, saved);
  const restored = await repo.replaceKitchen(incoming.data, saved.revision);
  assert.deepEqual(await repo.load(), restored);
  repo.close();
});
