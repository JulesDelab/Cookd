import test from "node:test";
import assert from "node:assert/strict";
import {
  emptyKitchen,
  recipeToForm,
  formToRecipe,
  recipeErrors,
  type Quantity,
  type Unit,
} from "../src/domain/model";
import { calculationQuantity, combineQuantities } from "../src/domain/units";
import { fullBackup } from "../src/domain/backup";
import { validateKitchen } from "../src/domain/validation";
import {
  newSession,
  resolveSession,
  updateSessionInput,
  scalingToForm,
} from "../src/domain/sessions";
import { quantityText } from "../src/domain/display";
import { fixture, selected, stock } from "./fixtures";

const q = (amount: number | null, unit: Unit): Quantity => ({
  amount,
  unit,
});
function milkKitchen() {
  const k = fixture();
  k.ingredients[0].name = "Lait";
  k.ingredients[0].defaultUnit = "ml";
  k.ingredients[0].packageAmount = 1000;
  k.ingredients[0].conversionRates = [];
  k.recipes[0].ingredients[0] = {
    ...k.recipes[0].ingredients[0],
    ...q(1, "cup"),
  };
  k.recipes[1].ingredients[0] = {
    ...k.recipes[1].ingredients[0],
    ...q(2, "tbsp"),
  };
  return k;
}

test("fresh kitchens have Canadian volumes and existing settings must be complete", () => {
  assert.deepEqual(emptyKitchen().preferences.measures, {
    cup: 250,
    tbsp: 15,
    tsp: 5,
  });
  const custom = fixture();
  custom.preferences.measures = { cup: 240, tbsp: 20, tsp: 6 };
  assert.deepEqual(
    validateKitchen(custom).preferences.measures,
    custom.preferences.measures,
  );
  for (const measures of [
    undefined,
    null,
    {},
    { cup: 240 },
    { cup: 250, tbsp: null, tsp: 5 },
    { cup: 0, tbsp: 15, tsp: 5 },
  ]) {
    const raw = fixture() as any;
    raw.preferences.measures = measures;
    assert.throws(() => validateKitchen(raw), /invalides/);
  }
});

test("household totals follow current kitchen settings and preserve source quantities", () => {
  const k = milkKitchen();
  const before = structuredClone(k.recipes);
  const required = () =>
    combineQuantities(
      k.recipes.map((recipe) => recipe.ingredients[0]),
      k.preferences.measures,
      k.ingredients[0],
    );
  assert.deepEqual(required(), q(1.12, "cup"));
  k.preferences.measures = { cup: 240, tbsp: 20, tsp: 6 };
  assert.deepEqual(required(), q(1.16666666667, "cup"));
  k.preferences.measures.cup = 300;
  assert.deepEqual(required(), q(1.13333333333, "cup"));
  assert.deepEqual(k.recipes, before);
});

test("same-unit totals work without ingredient conversions", () => {
  for (const unit of ["cup", "tbsp", "tsp", "piece", "package"] as Unit[]) {
    assert.deepEqual(combineQuantities([q(1, unit), q(2, unit)]), q(3, unit));
  }
  assert.deepEqual(calculationQuantity(q(1e13, "package")), {
    error: "too-large",
    unit: "package",
  });
  assert.deepEqual(calculationQuantity(q(null, "package")), {
    error: "missing-quantity",
    unit: "package",
  });
});

test("regrouping retains the first unit and uses current ingredient conversions", () => {
  const k = milkKitchen(),
    measures = k.preferences.measures,
    milk = k.ingredients[0];
  assert.deepEqual(
    combineQuantities([q(1, "cup"), q(50, "ml")], measures, milk),
    q(1.2, "cup"),
  );
  assert.deepEqual(
    combineQuantities([q(50, "ml"), q(1, "cup")], measures, milk),
    q(300, "ml"),
  );
  assert.deepEqual(combineQuantities([q(1, "cup"), q(50, "g")]), {
    error: "missing-definition",
    unit: "g",
  });
});

test("portion scaling and the rescue export retain source units without requiring conversions", () => {
  const k = milkKitchen();
  for (const unit of [
    "cup",
    "tbsp",
    "tsp",
    "g",
    "ml",
    "piece",
    "package",
  ] as Unit[]) {
    const r = k.recipes[0];
    r.ingredients[0] = { ...r.ingredients[0], ...q(1.25, unit) };
    r.steps[0] = {
      id: "free-text",
      text: "Versez 1,25 tasse et chauffez à 181 °C pendant 3 min.",
    };
    assert.deepEqual(recipeErrors(r, k.ingredients), {});
    const session = selected(r.id, 4);
    const scale = resolveSession(r, session, k.preferences.measures);
    assert.deepEqual(scale, { factor: 2, portions: 4 });
    assert.ok(!("error" in scale));
    const expected = {
      cup: "2,5 tasses",
      tbsp: "2,5 c. à soupe",
      tsp: "2,5 c. à thé",
      g: "5 g",
      ml: "5 ml",
      piece: "2,5 unités",
      package: "2,5 emballages",
    };
    assert.equal(
      quantityText(
        {
          ...r.ingredients[0],
          amount: r.ingredients[0].amount! * scale.factor,
        },
        k.preferences.rounding,
      ),
      expected[unit],
    );
    assert.equal(
      formToRecipe(recipeToForm(r), "ready").ingredients[0].unit,
      unit,
    );
    const exported = fullBackup(k).data.recipes[0];
    assert.deepEqual(exported.ingredients, r.ingredients);
    assert.deepEqual(exported.steps, r.steps);
  }
});

test("ingredient scaling resolves household measures at calculation time", () => {
  const k = milkKitchen(),
    r = k.recipes[0];
  const session = {
    ...newSession(r),
    scaling: {
      method: "ingredient" as const,
      ingredientId: k.ingredients[0].id,
      target: q(500, "ml"),
    },
  };
  assert.deepEqual(
    resolveSession(r, session, k.preferences.measures, k.ingredients),
    {
      factor: 2,
      portions: 4,
    },
  );
  k.preferences.measures.cup = 200;
  assert.deepEqual(
    resolveSession(r, session, k.preferences.measures, k.ingredients),
    {
      factor: 2.5,
      portions: 5,
    },
  );
  const form = scalingToForm(session.scaling);
  assert.equal(
    updateSessionInput(
      r,
      newSession(r),
      form,
      k.preferences.measures,
      k.ingredients,
    ).inputDraft,
    null,
  );
});

test("the rescue export keeps custom measures and source quantities", () => {
  const kitchen = milkKitchen();
  kitchen.preferences.measures = { cup: 240, tbsp: 20, tsp: 6 };
  kitchen.pantry = [stock(1, "cup")];
  const backup = JSON.parse(JSON.stringify(fullBackup(kitchen)));
  assert.deepEqual(backup.data, kitchen);
});
