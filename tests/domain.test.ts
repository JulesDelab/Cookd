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
import { captureConversion, convertQuantity } from "../src/domain/units";
import { shopping, leftovers } from "../src/domain/shopping";
import {
  validateKitchen,
  parseBackup,
  fullBackup,
  recipeBackup,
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
  convertQuantity({
    amount,
    unit,
    conversionSnapshot: captureConversion(unit, ingredient, measures),
  });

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
});

test("editing a saved recipe creates a valid recoverable form and preserves fields", () => {
  const k = fixture();
  const form = recipeToForm(k.recipes[0]);
  k.draft = { form, updatedAt: new Date().toISOString() };
  assert.doesNotThrow(() => validateKitchen(k));
  const saved = formToRecipe(form, "ready");
  assert.deepEqual({ ...saved, updatedAt: recipeA.updatedAt }, recipeA);
});

test("fractional package boundaries do not overbuy and tiny quantities stay visible", () => {
  const k = fixture();
  k.ingredients[0].purchasePackage!.usableContent = { amount: 0.1, unit: "g" };
  k.recipes[0].ingredients[0].amount = 0.1;
  k.recipes[1].ingredients[0].amount = 0.0002;
  k.selection = k.recipes.map((r) => selected(r.id, 2));
  assert.equal(shopping(k).rows[0].purchaseCount, 3);
  assert.equal(shopping(k).rows[0].remaining, 0);
  k.recipes[0].ingredients[0].amount = 0.00001;
  k.selection = [selected("recipe-a", 2)];
  assert.equal(shopping(k).rows[0].shortage, 0.00001);
  assert.notEqual(Number(displayNumber(0.00001)), 0);
});

test("whole pieces round explicitly; changed portions and stock recalculate without consumption", () => {
  const k = fixture();
  k.ingredients[0].purchasePackage = null;
  k.recipes[0].ingredients[0].unit = "piece";
  k.recipes[0].ingredients[0].amount = 1.5;
  k.selection = [selected("recipe-a", 2)];
  assert.equal(shopping(k).rows[0].purchaseCount, 2);
  assert.equal(shopping(k).rows[0].remaining, 0.5);
  k.selection[0].scaling = { method: "portions", portions: 4 };
  k.pantry = [stock(1, "piece")];
  assert.equal(shopping(k).rows[0].shortage, 2);
  assert.equal(
    k.pantry[0].mode === "measured" ? k.pantry[0].quantities[0].amount : null,
    1,
  );
});

test("similar imported names need an explicit choice, and raw/cooked forms remain separate", () => {
  const current = fixture();
  const imported = fixture();
  imported.ingredients[0] = {
    ...cheddar,
    id: "other",
    name: "Cheddr",
    aliases: [],
  };
  assert.equal(importChoices(current, imported)["other"], "");
  imported.ingredients[0].form = "cooked";
  assert.equal(importChoices(current, imported)["other"], "new");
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
test("identity uses explicit aliases and form; similarity is only a suggestion", () => {
  assert.equal(matches("CHEDDAR cheese", [cheddar])[0].exact, true);
  assert.equal(matches("cheddr", [cheddar])[0].exact, false);
  assert.equal(
    sameIdentity(cheddar, {
      ...cheddar,
      id: "other",
      name: "Feta",
      aliases: [],
    }),
    false,
  );
  assert.equal(
    sameIdentity(cheddar, { ...cheddar, id: "cooked", form: "cooked" }),
    false,
  );
  assert.ok(ingredientErrors({ ...cheddar, id: "duplicate" }, [cheddar]).name);
});
test("mass and volume normalize; no implicit household or mass-volume conversion", () => {
  const m = emptyKitchen().preferences.measures;
  assert.deepEqual(convert(0.15, "kg", cheddar, m), { amount: 150, unit: "g" });
  assert.deepEqual(convert(0.2, "l", cheddar, m), { amount: 200, unit: "ml" });
  assert.ok("error" in convert(1, "cup", cheddar, m));
  assert.deepEqual(convert(2, "cup", cheddar, { ...m, cup: 240 }), {
    amount: 480,
    unit: "ml",
  });
  assert.ok("error" in convert(NaN, "g", cheddar, m));
  assert.deepEqual(convert(1, "piece", cheddar, m), {
    amount: 1,
    unit: "piece",
  });
  assert.deepEqual(convert(2, "piece", { ...cheddar, pieceWeightG: 50 }, m), {
    amount: 100,
    unit: "g",
  });
});
test("shopping acceptance: 100 g + .15 kg minus 75 g = 175 g; one 200 g pack leaves 25 g", () => {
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
      conversionSnapshot: null,
      ingredientId: cheddar.id,
      kind: "taste",
      amount: null,
      unit: "g",
    },
    {
      id: "unknown-cup",
      conversionSnapshot: null,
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
  assert.equal(list.issues[0].code, "missing-definition");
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
    aliases: [],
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
  backup.data.ingredients[0].purchasePackage!.usableContent = {
    amount: 500,
    unit: "g",
  };
  assert.equal(importChoices(k, backup.data)[cheddar.id], "");
  assert.throws(
    () => applyImport(k, backup, "merge", {}, "copy"),
    /Choisissez une correspondance/,
  );
});
test("household definitions cannot silently change when merging a recipe", () => {
  const k = fixture();
  k.recipes[0].ingredients[0].unit = "cup";
  k.preferences.measures.cup = 240;
  k.recipes[0].ingredients[0].conversionSnapshot = captureConversion(
    "cup",
    k.ingredients[0],
    k.preferences.measures,
  );
  const b = recipeBackup(k, k.recipes[0]);
  const imported = applyImport(
    emptyKitchen(),
    b,
    "merge",
    { [cheddar.id]: "new" },
    "copy",
  );
  assert.equal(imported.preferences.measures.cup, null);
  assert.deepEqual(convertQuantity(imported.recipes[0].ingredients[0]), {
    amount: 24000,
    unit: "ml",
  });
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
