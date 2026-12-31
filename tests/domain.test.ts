import test from "node:test";
import assert from "node:assert/strict";
import {
  emptyKitchen,
  newForm,
  formToRecipe,
  recipeErrors,
  recipeToForm,
} from "../src/domain/model";
import { matches, ingredientErrors } from "../src/domain/ingredients";
import {
  convertQuantity,
  quantityDifference,
  quantityTotal,
} from "../src/domain/units";
import { fullBackup } from "../src/domain/backup";
import { validateKitchen } from "../src/domain/validation";
import { fixture, cheddar, recipeA, selected } from "./fixtures";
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

test("pantry subtraction is optional and the preference is included in the rescue export", () => {
  const k = fixture();
  k.preferences.subtractPantry = false;
  assert.equal(
    JSON.parse(JSON.stringify(fullBackup(k))).data.preferences.subtractPantry,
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

test("optional recipe times round-trip as whole minutes and blank values clear them", () => {
  const kitchen = fixture();
  const form = {
    ...recipeToForm(kitchen.recipes[0]),
    prepMinutes: " 15 ",
    cookMinutes: "0",
  };
  const recipe = formToRecipe(form, "ready");
  assert.equal(recipe.prepMinutes, 15);
  assert.equal(recipe.cookMinutes, 0);
  assert.equal(recipeToForm(recipe).prepMinutes, "15");
  assert.equal(recipeToForm(recipe).cookMinutes, "0");
  kitchen.recipes[0] = recipe;
  kitchen.draft = { form, updatedAt: recipe.updatedAt };
  assert.equal(fullBackup(kitchen).data.recipes[0].prepMinutes, 15);
  assert.equal(fullBackup(kitchen).data.draft?.form.cookMinutes, "0");
  assert.equal(
    formToRecipe({ ...form, prepMinutes: "" }, "ready").prepMinutes,
    null,
  );
  for (const invalid of ["-2", "2,5", "15 min", "2147483648"]) {
    const recipe = formToRecipe({ ...form, cookMinutes: invalid }, "ready");
    assert.ok(recipeErrors(recipe, kitchen.ingredients).cookMinutes, invalid);
  }
});

test("quantity totals retain small terms and differences respect the scale of the inputs", () => {
  assert.equal(
    quantityTotal([1e12, 0.00004, 0.00004, 0.00004]),
    1e12 + 0.00012,
  );
  assert.equal(quantityDifference(0.1 + 0.2, 0.3), 0);
  assert.ok(quantityDifference(80, 55 - 1e-10) > 25);
  assert.equal(quantityDifference(1e-15, 0), 1e-15);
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
test("ingredient matching distinguishes exact names from near matches", () => {
  assert.equal(matches("CHEDDAR", [cheddar])[0].exact, true);
  assert.equal(matches("cheddar cheese", [cheddar])[0].exact, false);
  assert.equal(matches("cheddr", [cheddar])[0].exact, false);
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
test("duplicate cooking sessions are rejected", () => {
  const k = fixture();
  k.selection = [selected("recipe-a", 4), selected("recipe-a", 4)];
  assert.throws(() => validateKitchen(k), /Doublons.*recettes choisies/);
});
test("the rescue export includes active draft and relationships", () => {
  const k = fixture();
  const f = newForm();
  f.title = "Unfinished";
  f.ingredients[0].ingredientId = cheddar.id;
  f.ingredients[0].amount = "not finished";
  k.draft = { form: f, updatedAt: "2026-10-17T12:00:00.000Z" };
  const restored = JSON.parse(JSON.stringify(fullBackup(k))).data;
  assert.deepEqual(restored, k);
});
test("dangling references, duplicate IDs and nonfinite quantities are rejected", () => {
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

test("the rescue export retains its version and validates its fields", () => {
  const k = fixture();
  const backup = fullBackup(k);
  assert.equal(backup.version, 7);
  assert.equal(backup.data.schemaVersion, 7);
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
    aliases: [""],
    form: "raw",
    pieceWeightG: null,
    purchasePackage: null,
  })) {
    const raw = structuredClone(backup) as any;
    raw.data.ingredients[0][field] = value;
    const before = structuredClone(raw);
    assert.throws(() => validateKitchen(raw.data), /invalides/);
    assert.deepEqual(raw, before);
  }
  const raw = structuredClone(backup) as any;
  raw.data.ingredients[0].aliases = ["farine blanche"];
  assert.deepEqual(validateKitchen(raw.data).ingredients[0].aliases, [
    "farine blanche",
  ]);
  raw.data.recipes[0].ingredients[0].conversionSnapshot = null;
  assert.throws(() => validateKitchen(raw.data), /invalides/);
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
