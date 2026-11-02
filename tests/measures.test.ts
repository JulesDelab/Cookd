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
import {
  convertQuantity,
  calculationQuantity,
  combineQuantities,
} from "../src/domain/units";
import {
  validateKitchen,
  fullBackup,
  recipeBackup,
  parseBackup,
  applyImport,
  importChoices,
} from "../src/domain/backup";
import { shopping, leftovers } from "../src/domain/shopping";
import {
  newSession,
  resolveSession,
  updateSessionInput,
  scalingToForm,
} from "../src/domain/sessions";
import { quantityText } from "../src/domain/display";
import { shoppingText } from "../src/domain/shoppingText";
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
  k.selection = k.recipes.map((r) => newSession(r, true));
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

test("recipes use live kitchen measures without being edited or mutated", () => {
  const raw = milkKitchen() as any;
  const k = validateKitchen(raw);
  k.pantry = [stock(100, "ml")];
  const original = structuredClone(k);
  const first = shopping(k).rows[0];
  assert.equal(first.required, 280);
  assert.equal(first.available, 100);
  assert.equal(first.shortage, 180);
  assert.equal(first.purchaseCount, 1);
  assert.equal(first.remaining, 820);
  assert.deepEqual(k, original);
  k.preferences.measures = { cup: 240, tbsp: 20, tsp: 6 };
  assert.equal(shopping(k).rows[0].required, 280);
  k.preferences.measures.cup = 300;
  assert.equal(shopping(k).rows[0].required, 340);
  assert.deepEqual({ ...k, preferences: original.preferences }, original);
});

test("all household entries follow current kitchen settings", () => {
  const k = milkKitchen();
  const before = structuredClone(k.recipes);
  assert.equal(shopping(k).rows[0].required, 280);
  k.preferences.measures.cup = 300;
  assert.equal(shopping(k).rows[0].required, 330);
  assert.deepEqual(
    convertQuantity(
      k.recipes[0].ingredients[0],
      false,
      k.preferences.measures,
      k.ingredients[0],
    ),
    { amount: 300, unit: "ml" },
  );
  assert.deepEqual(k.recipes, before);
});

test("cup and spoon stock compares with metric volumes in either direction", () => {
  const k = milkKitchen();
  k.selection = [selected()];
  k.pantry = [stock(100, "ml")];
  assert.equal(shopping(k).rows[0].shortage, 150);
  k.recipes[0].ingredients[0] = {
    ...k.recipes[0].ingredients[0],
    ...q(300, "ml"),
  };
  k.pantry = [
    {
      ingredientId: k.ingredients[0].id,
      mode: "measured",
      quantities: [q(1, "cup"), q(2, "tbsp"), q(1, "tsp")],
    },
  ];
  const originalStock = structuredClone(k.pantry);
  assert.equal(shopping(k).rows[0].available, 285);
  assert.equal(shopping(k).rows[0].shortage, 15);
  k.preferences.measures.cup = 300;
  assert.equal(shopping(k).rows[0].shortage, 0);
  assert.equal(
    leftovers(k, k.ingredients[0].id).find(
      (s) => s.recipe.id === k.recipes[0].id,
    )?.complete,
    true,
  );
  assert.deepEqual(k.pantry, originalStock);
});

test("volume-to-weight comparisons stay unresolved and show the original quantities", () => {
  const k = milkKitchen();
  k.selection = [selected()];
  k.pantry = [stock(100, "g")];
  const list = shopping(k);
  assert.equal(list.rows[0].required, 250);
  assert.equal(list.rows[0].available, 0);
  assert.equal(list.rows[0].stockKnown, false);
  assert.ok(list.issues.some((i) => i.code === "incompatible-stock"));
  assert.deepEqual(list.rows[0].sources, [q(1, "cup")]);
  const text = shoppingText(k);
  assert.match(text, /1 tasse/);
  assert.match(text, /Provisions saisies : 100 g/);
  assert.match(text, /Besoins des recettes : 1 tasse/);
  assert.match(text, /stock à vérifier/);
  assert.equal(
    leftovers(k, k.ingredients[0].id).find(
      (s) => s.recipe.id === k.recipes[0].id,
    )?.complete,
    false,
  );
});

test("same-unit totals and stock comparisons work without ingredient conversions", () => {
  const k = milkKitchen();
  k.ingredients[0].packageAmount = null;
  k.ingredients[0].conversionRates = [];
  for (const unit of ["cup", "tbsp", "tsp", "piece", "package"] as Unit[]) {
    k.recipes[0].ingredients[0] = {
      ...k.recipes[0].ingredients[0],
      ...q(1, unit),
    };
    k.recipes[1].ingredients[0] = {
      ...k.recipes[1].ingredients[0],
      ...q(2, unit),
    };
    k.pantry = [stock(1, unit)];
    const row = shopping(k).rows[0];
    const normalized = calculationQuantity(
      q(1, unit),
      k.preferences.measures,
      false,
      k.ingredients[0],
    );
    assert.ok(!("error" in normalized));
    assert.equal(row.required, normalized.amount * 3);
    assert.equal(row.shortage, normalized.amount * 2);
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

test("portion scaling and recipe exports retain source units without requiring conversions", () => {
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
      kind: "text",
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
    const exported = parseBackup(JSON.stringify(recipeBackup(k, r))).data
      .recipes[0];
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

test("backups preserve custom measures and reusable rates without changing recipe or stock units", () => {
  const incoming = milkKitchen();
  incoming.preferences.measures = { cup: 240, tbsp: 20, tsp: 6 };
  incoming.pantry = [stock(1, "cup")];
  const backup = parseBackup(JSON.stringify(fullBackup(incoming)));
  const local = emptyKitchen();
  const restored = applyImport(local, backup, "replace", {}, "keep");
  assert.deepEqual(restored.preferences, incoming.preferences);
  assert.deepEqual(restored.pantry, incoming.pantry);
  const merged = applyImport(
    local,
    backup,
    "merge",
    importChoices(local, incoming),
    "copy",
  );
  assert.deepEqual(merged.preferences, local.preferences);
  assert.deepEqual(
    merged.recipes[0].ingredients,
    incoming.recipes[0].ingredients,
  );
  assert.equal(
    shopping({ ...merged, selection: [newSession(merged.recipes[0], true)] })
      .rows[0].required,
    250,
  );
});
