import test from "node:test";
import assert from "node:assert/strict";
import {
  emptyKitchen,
  newForm,
  formToRecipe,
  recipeErrors,
  displayNumber,
  recipeToForm,
} from "../src/domain/model";
import {
  matches,
  sameIdentity,
  ingredientErrors,
} from "../src/domain/ingredients";
import { convertQuantity } from "../src/domain/units";
import { shopping, leftovers } from "../src/domain/shopping";
import {
  validateKitchen,
  parseBackup,
  fullBackup,
  recipeBackup,
  recipeFilename,
  applyImport,
  importChoices,
} from "../src/domain/backup";
import { fixture, cheddar, recipeA, selected, stock } from "./fixtures";
const convert = (
  amount: number,
  unit: import("../src/domain/model").Unit,
  ingredient: typeof cheddar,
  measures: ReturnType<typeof emptyKitchen>["preferences"]["measures"],
) =>
  convertQuantity(
    {
      amount,
      unit,
    },
    false,
    measures,
    ingredient,
  );

test("pantry subtraction is optional, persists in backups, and does not disable leftover stock checks", () => {
  const k = fixture();
  k.selection = [selected("recipe-a", 2)];
  k.pantry = [stock(75, "g")];
  k.preferences.subtractPantry = false;
  assert.equal(shopping(k).rows[0].shortage, 100);
  assert.equal(leftovers(k, cheddar.id)[0].additional[0].shortage, 25);
  assert.equal(
    parseBackup(JSON.stringify(fullBackup(k))).data.preferences.subtractPantry,
    false,
  );
  const older = structuredClone(k) as any;
  delete older.preferences.subtractPantry;
  assert.throws(() => validateKitchen(older), /invalides/);
  older.preferences.subtractPantry = "invalid";
  assert.throws(() => validateKitchen(older), /invalides/);
});

test("editing a saved recipe creates a valid recoverable form and preserves fields", () => {
  const k = fixture();
  const form = recipeToForm(k.recipes[0]);
  k.draft = { form, updatedAt: new Date().toISOString() };
  assert.doesNotThrow(() => validateKitchen(k));
  const saved = formToRecipe(form, "ready");
  assert.deepEqual({ ...saved, updatedAt: recipeA.updatedAt }, recipeA);
});

test("scaling and pantry subtraction respect exact package boundaries and genuine excess", () => {
  const k = fixture();
  k.recipes[0].portions = 6;
  k.recipes[0].ingredients[0].amount = 480;
  k.ingredients[0].packageAmount = 25;
  k.selection = [selected("recipe-a", 1)];
  for (const [available, shortage, packages] of [
    [55, 25, 1],
    [80, 0, 0],
    [5, 75, 3],
  ]) {
    k.pantry = [stock(available)];
    const row = shopping(k).rows[0];
    assert.equal(row.required, 80);
    assert.equal(row.shortage, shortage);
    assert.equal(row.purchaseCount, packages);
    assert.equal(row.remaining, 0);
  }
  k.pantry = [stock(55 - 1e-10)];
  assert.equal(shopping(k).rows[0].purchaseCount, 2);
  k.recipes[0].ingredients[0].amount = 6e-15;
  k.pantry = [];
  assert.equal(shopping(k).rows[0].purchaseCount, 1);
});

test("fractional package boundaries do not overbuy and tiny quantities stay visible", () => {
  const k = fixture();
  k.ingredients[0].packageAmount = 0.1;
  k.recipes[0].ingredients[0].amount = 0.1;
  k.recipes[1].ingredients[0].amount = 0.2;
  k.selection = k.recipes.map((r) => selected(r.id, 2));
  assert.equal(shopping(k).rows[0].purchaseCount, 3);
  assert.equal(shopping(k).rows[0].remaining, 0);
  k.recipes[0].ingredients[0].amount = 0.00001;
  k.selection = [selected("recipe-a", 2)];
  assert.equal(shopping(k).rows[0].shortage, 0.00001);
  assert.notEqual(Number(displayNumber(0.00001)), 0);
});

test("counted quantities do not invent purchase counts; portions and stock recalculate without consumption", () => {
  const k = fixture();
  k.ingredients[0].defaultUnit = "piece";
  k.ingredients[0].packageAmount = null;
  k.ingredients[0].conversionRates = [];
  k.recipes[0].ingredients[0].unit = "piece";
  k.recipes[0].ingredients[0].amount = 1.5;
  k.selection = [selected("recipe-a", 2)];
  assert.equal(shopping(k).rows[0].purchaseCount, undefined);
  assert.equal(shopping(k).rows[0].remaining, undefined);
  k.selection[0].scaling = { method: "portions", portions: 4 };
  k.pantry = [stock(1, "piece")];
  assert.equal(shopping(k).rows[0].shortage, 2);
  assert.equal(
    k.pantry[0].mode === "measured" ? k.pantry[0].quantities[0].amount : null,
    1,
  );
});

test("similar imported names need an explicit choice before deliberate mapping", () => {
  const current = fixture();
  const imported = fixture();
  imported.ingredients[0] = {
    ...cheddar,
    id: "other",
    name: "Cheddr",
  };
  assert.equal(importChoices(current, imported)["other"], "");
});
test("a fresh kitchen has no recipes, ingredients, stock or seeded data", () =>
  assert.deepEqual(emptyKitchen().recipes, []));
test("empty and invalid form quantities stay unknown; ready validation points to fields", () => {
  const f = newForm();
  f.ingredients[0].amount = "-3";
  const r = formToRecipe(f, "draft");
  assert.equal(r.portions, null);
  assert.equal(r.ingredients[0].amount, null);
  assert.ok(recipeErrors(r, [])["ingredient-0"]);
  assert.ok(recipeErrors(r, []).title);
  const k = emptyKitchen();
  k.recipes = [r];
  assert.doesNotThrow(() => validateKitchen(k));
  r.status = "ready";
  assert.throws(() => validateKitchen(k), /renseignements manquent/);
});
test("identity uses the name only and duplicate names do not merge records", () => {
  assert.equal(matches("CHEDDAR", [cheddar])[0].exact, true);
  assert.equal(matches("cheddar cheese", [cheddar])[0].exact, false);
  assert.equal(matches("cheddr", [cheddar])[0].exact, false);
  assert.equal(
    sameIdentity(cheddar, {
      ...cheddar,
      id: "other",
      name: "Feta",
    }),
    false,
  );
  assert.equal(sameIdentity(cheddar, { ...cheddar, id: "separate" }), true);
  assert.equal(
    ingredientErrors({ ...cheddar, id: "duplicate", defaultUnit: "g" }).name,
    undefined,
  );
});
test("household volumes need an ml ingredient and weight conversions need explicit rates", () => {
  const m = emptyKitchen().preferences.measures;
  assert.deepEqual(convert(150, "g", cheddar, m), { amount: 150, unit: "g" });
  const milk = { ...cheddar, defaultUnit: "ml" as const };
  assert.deepEqual(convert(1, "cup", milk, m), { amount: 250, unit: "ml" });
  assert.deepEqual(convert(2, "cup", milk, { ...m, cup: 240 }), {
    amount: 480,
    unit: "ml",
  });
  assert.ok("error" in convert(1, "cup", cheddar, m));
  assert.ok("error" in convert(NaN, "g", cheddar, m));
  assert.deepEqual(convert(1, "piece", cheddar, m), {
    amount: 1,
    unit: "piece",
  });
  assert.deepEqual(
    convert(
      2,
      "piece",
      { ...cheddar, conversionRates: [{ from: "piece", to: "g", factor: 50 }] },
      m,
    ),
    { amount: 100, unit: "g" },
  );
});
test("shopping acceptance: 100 g + 150 g minus 75 g = 175 g; one 200 g pack leaves 25 g", () => {
  const k = fixture();
  k.selection = k.recipes.map((r) => selected(r.id, 2));
  k.pantry = [stock(75, "g")];
  const before = JSON.stringify(k);
  const list = shopping(k);
  assert.equal(list.rows[0].required, 250);
  assert.equal(list.rows[0].shortage, 175);
  assert.equal(list.rows[0].purchaseCount, 1);
  assert.equal(list.rows[0].remaining, 25);
  assert.equal(JSON.stringify(k), before);
  assert.deepEqual(shopping(k), list);
});
test("portion scaling and duplicate selection cannot add requirements twice", () => {
  const k = fixture();
  k.selection = [selected("recipe-a", 4), selected("recipe-a", 4)];
  assert.equal(shopping(k).rows[0].required, 200);
  assert.throws(() => validateKitchen(k), /Doublons.*recettes choisies/);
});
test("unsupported and to-taste quantities stay separate from numeric shopping requirements", () => {
  const k = fixture();
  k.recipes[0].ingredients.push(
    {
      id: "taste",
      ingredientId: cheddar.id,
      kind: "taste",
      amount: null,
      unit: "g",
    },
    {
      id: "unknown-cup",
      ingredientId: cheddar.id,
      kind: "amount",
      amount: 1,
      unit: "cup",
    },
  );
  k.selection = [selected("recipe-a", 2)];
  const list = shopping(k);
  assert.equal(list.rows[0].required, 100);
  assert.equal(list.taste.length, 1);
  assert.equal(list.rows[1].required, 1);
  assert.equal(list.rows[1].unit, "cup");
  assert.ok(list.issues.some((i) => i.code === "missing-definition"));
});
test("incompatible stock is never subtracted, and quantities are flagged", () => {
  const k = fixture();
  k.selection = [selected("recipe-a", 2)];
  k.pantry = [stock(75, "ml")];
  const list = shopping(k);
  assert.equal(list.rows[0].shortage, 100);
  assert.equal(list.issues[0].code, "incompatible-stock");
});
test("full kitchen backup round-trip includes active draft and relationships", () => {
  const k = fixture();
  const f = newForm();
  f.title = "Unfinished";
  f.ingredients[0].ingredientId = cheddar.id;
  f.ingredients[0].amount = "not finished";
  k.draft = { form: f, updatedAt: "2026-10-17T12:00:00.000Z" };
  const restored = parseBackup(JSON.stringify(fullBackup(k))).data;
  assert.deepEqual(restored, k);
});
test("individual recipe export includes exactly the needed definitions", () => {
  const k = fixture();
  k.ingredients.push({
    ...cheddar,
    id: "unrelated",
    name: "Unrelated",
  });
  const b = parseBackup(JSON.stringify(recipeBackup(k, recipeA)));
  assert.equal(b.data.recipes.length, 1);
  assert.equal(b.data.ingredients.length, 1);
  const empty = emptyKitchen();
  const merged = applyImport(
    empty,
    b,
    "merge",
    importChoices(empty, b.data),
    "keep",
  );
  assert.equal(
    merged.recipes[0].ingredients[0].ingredientId,
    merged.ingredients[0].id,
  );
});
test("merge retains stock and draft, handles same-ID recipes deliberately, and requires conflict choices", () => {
  const k = fixture();
  k.pantry = [stock(10, "g")];
  const backup = fullBackup(fixture());
  const choices = importChoices(k, backup.data);
  const kept = applyImport(k, backup, "merge", choices, "keep");
  assert.equal(kept.recipes.length, 2);
  assert.equal(
    kept.pantry[0].mode === "measured"
      ? kept.pantry[0].quantities[0].amount
      : null,
    10,
  );
  const copied = applyImport(k, backup, "merge", choices, "copy");
  assert.equal(copied.recipes.length, 4);
  assert.equal(new Set(copied.recipes.map((r) => r.id)).size, 4);
  backup.data.ingredients[0].packageAmount = 500;
  assert.equal(importChoices(k, backup.data)[cheddar.id], "");
  assert.throws(
    () => applyImport(k, backup, "merge", {}, "copy"),
    /Choisissez une correspondance/,
  );
});
test("recipe merges keep local household settings and preserve source quantities", () => {
  const incoming = fixture();
  incoming.ingredients[0].defaultUnit = "ml";
  incoming.recipes[0].ingredients[0].unit = "cup";
  incoming.preferences.measures.cup = 240;
  const b = recipeBackup(incoming, incoming.recipes[0]);
  const local = emptyKitchen();
  const merged = applyImport(
    local,
    b,
    "merge",
    { [cheddar.id]: "new" },
    "copy",
  );
  assert.equal(merged.preferences.measures.cup, 250);
  assert.deepEqual(
    merged.recipes[0].ingredients,
    incoming.recipes[0].ingredients,
  );
  assert.deepEqual(
    convertQuantity(
      merged.recipes[0].ingredients[0],
      false,
      merged.preferences.measures,
      merged.ingredients[0],
    ),
    { amount: 25000, unit: "ml" },
  );
});
test("invalid, unsupported, dangling, duplicate and nonfinite backup data are rejected", () => {
  assert.throws(() => parseBackup("{broken"), /JSON valide/);
  assert.throws(
    () => parseBackup('{"version":1,"favourites":[]}'),
    /version non compatible/,
  );
  let k = fixture();
  k.ingredients = [];
  assert.throws(() => validateKitchen(k), /ingrédient.*introuvable/);
  k = fixture();
  k.recipes[0].ingredients[0].amount = Infinity;
  assert.throws(
    () => validateKitchen(k),
    /données de la cuisine sont invalides/,
  );
  k = fixture();
  k.ingredients.push(cheddar);
  assert.throws(
    () => validateKitchen(k),
    /Doublons.*identifiants d’ingrédients/,
  );
});
test("leftover suggestions use only exact saved ingredient IDs and disclose missing ingredients", () => {
  const k = fixture();
  k.pantry = [stock(120, "g")];
  const ranked = leftovers(k, cheddar.id);
  assert.equal(ranked[0].recipe.id, "recipe-a");
  assert.equal(ranked[0].complete, true);
  assert.equal(ranked[1].additional[0].shortage, 30);
  assert.deepEqual(leftovers(k, "feta"), []);
});

test("the new format exports only current fields and rejects legacy fields even in a relabelled backup", () => {
  const k = fixture();
  const backup = fullBackup(k);
  assert.equal(backup.version, 5);
  assert.equal(backup.data.schemaVersion, 5);
  assert.deepEqual(Object.keys(backup.data.ingredients[0]).sort(), [
    "conversionRates",
    "defaultUnit",
    "id",
    "name",
    "packageAmount",
  ]);
  assert.deepEqual(Object.keys(backup.data.recipes[0].ingredients[0]).sort(), [
    "amount",
    "id",
    "ingredientId",
    "kind",
    "unit",
  ]);
  for (const [field, value] of Object.entries({
    aliases: [],
    form: "raw",
    pieceWeightG: null,
    purchasePackage: null,
  })) {
    const raw = structuredClone(backup) as any;
    raw.data.ingredients[0][field] = value;
    const before = structuredClone(raw);
    assert.throws(() => parseBackup(JSON.stringify(raw)), /invalides/);
    assert.deepEqual(raw, before);
  }
  for (const format of ["cookd-kitchen", "cookd-recipe"]) {
    for (const version of [1, 2, 3]) {
      assert.throws(
        () => parseBackup(JSON.stringify({ ...backup, format, version })),
        /version non compatible/,
      );
    }
  }
  const raw = structuredClone(backup) as any;
  raw.data.schemaVersion = 3;
  assert.throws(
    () => parseBackup(JSON.stringify(raw)),
    /version non compatible/,
  );
  raw.data.schemaVersion = 5;
  raw.data.recipes[0].ingredients[0].conversionSnapshot = null;
  assert.throws(() => parseBackup(JSON.stringify(raw)), /invalides/);
  assert.deepEqual(k, fixture());
});

test("all ingredient and preference fields are required instead of inferred or defaulted", () => {
  for (const field of ["defaultUnit", "packageAmount", "conversionRates"]) {
    const raw = fixture() as any;
    delete raw.ingredients[0][field];
    assert.throws(() => validateKitchen(raw), /invalides/);
  }
  for (const value of [null, undefined]) {
    const raw = fixture() as any;
    raw.ingredients[0].defaultUnit = value;
    assert.throws(() => validateKitchen(raw), /invalides/);
  }
  for (const field of [
    "subtractPantry",
    "measures",
    "temperatureDisplay",
    "rounding",
  ]) {
    for (const value of [null, undefined]) {
      const raw = fixture() as any;
      raw.preferences[field] = value;
      assert.throws(() => validateKitchen(raw), /invalides/);
    }
  }
});

test("recipe export filenames use the title and remain safe across filesystems", () => {
  assert.equal(recipeFilename("Crêpes"), "crepes.json");
  assert.equal(recipeFilename("Quiche sans pâte"), "quiche-sans-pate.json");
  assert.equal(
    recipeFilename("Pâtes courgette thon"),
    "pates-courgette-thon.json",
  );
  assert.equal(recipeFilename("Œufs à la crème"), "oeufs-a-la-creme.json");
  assert.equal(
    recipeFilename(' ../Ma recette: "test" / été\\hiver?* '),
    "ma-recette-test-ete-hiver.json",
  );
  assert.equal(recipeFilename(""), "recette.json");
  assert.equal(recipeFilename("... / *"), "recette.json");
  assert.equal(recipeFilename("CON"), "recette-con.json");
  assert.equal(recipeFilename("aux."), "recette-aux.json");
  assert.equal(recipeFilename("LPT¹"), "recette-lpt1.json");
  assert.equal(recipeFilename("寿司"), "寿司.json");
  const long = recipeFilename("𐐨".repeat(250));
  assert.ok(new TextEncoder().encode(long).length <= 255);
  assert.equal([...long.slice(0, -5)].length, 60);
  assert.ok([...long.slice(0, -5)].every((character) => character === "𐐨"));
  assert.doesNotMatch(long, /[<>:"/\\|?*\u0000-\u001f]/);
});
