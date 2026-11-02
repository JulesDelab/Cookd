import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { IngredientEditor } from "../src/ui/IngredientPicker";
import {
  type Ingredient,
  type Quantity,
  type Unit,
  emptyKitchen,
  recipeToForm,
  units,
} from "../src/domain/model";
import {
  validateKitchen,
  fullBackup,
  recipeBackup,
  parseBackup,
  applyImport,
  importChoices,
} from "../src/domain/backup";
import {
  calculationQuantity,
  conversionTo,
  withIngredientRate,
  combineQuantities,
} from "../src/domain/units";
import { shopping, leftovers } from "../src/domain/shopping";
import { newSession, resolveSession } from "../src/domain/sessions";
import { matches, ingredientErrors } from "../src/domain/ingredients";
import { replaceIngredient } from "../src/domain/ingredientUpdates";
import { recipeA } from "./fixtures";
const quantity = (amount: number | null, unit: Unit): Quantity => ({
  amount,
  unit,
});
const ingredient = (
  id = "flour",
  defaultUnit: Ingredient["defaultUnit"] = "g",
): Ingredient => ({
  id,
  name: id === "flour" ? "Farine" : "Lait",
  defaultUnit,
  packageAmount: null,
  conversionRates: [],
});
function kitchen(i = ingredient(), q = quantity(1, "cup")) {
  const k = emptyKitchen();
  k.ingredients = [i];
  k.recipes = [
    {
      ...structuredClone(recipeA),
      ingredients: [
        {
          ...quantity(1, "g"),
          ...q,
          id: "line",
          ingredientId: i.id,
          kind: "amount",
        },
      ],
    },
  ];
  k.selection = [newSession(k.recipes[0], true)];
  return validateKitchen(k);
}

test("ingredient editor has only name, default unit and optional package amount", () => {
  const html = renderToStaticMarkup(
    createElement(IngredientEditor, {
      initial: { ...ingredient(), packageAmount: 1000 },
      onSave: async () => {},
      onCancel: () => {},
    }),
  );
  assert.equal((html.match(/<input/g) || []).length, 2);
  assert.equal((html.match(/<select/g) || []).length, 1);
  for (const label of [
    "Nom",
    "Unité par défaut",
    "Quantité dans un emballage habituel",
  ])
    assert.ok(html.includes(label));
  assert.doesNotMatch(
    html,
    /Autres noms|Poids par unité|Contenu net|Forme de|égoutté/,
  );
  assert.deepEqual(units, [
    "g",
    "ml",
    "piece",
    "cup",
    "tbsp",
    "tsp",
    "package",
  ]);
  assert.equal(
    ingredientErrors({ ...ingredient(), name: "Farine" }).name,
    undefined,
  );
});

test("ingredient defaults are explicit and equal names keep distinct IDs", () => {
  const raw = kitchen() as any;
  delete raw.ingredients[0].defaultUnit;
  assert.throws(() => validateKitchen(raw), /invalides/);
  raw.ingredients[0].defaultUnit = "g";
  raw.ingredients.push({ ...raw.ingredients[0], id: "other" });
  assert.deepEqual(
    validateKitchen(raw).ingredients.map((i) => i.id),
    ["flour", "other"],
  );
  assert.equal(matches("FARINE", raw.ingredients).length, 2);
});

test("g and count ingredients require explicit cup or spoon rates and keep native totals", () => {
  for (const unit of ["g", "piece"] as const) {
    const k = kitchen(ingredient("flour", unit));
    k.pantry = [
      {
        ingredientId: "flour",
        mode: "measured",
        quantities: [quantity(0.5, "cup")],
      },
    ];
    const before = structuredClone(k);
    const row = shopping(k).rows[0];
    assert.equal(row.unit, "cup");
    assert.equal(row.required, 1);
    assert.equal(row.shortage, 0.5);
    assert.ok(shopping(k).issues.some((i) => i.code === "missing-definition"));
    assert.deepEqual(k, before);
    assert.deepEqual(
      combineQuantities(
        [quantity(1, "cup"), quantity(2, "cup")],
        k.preferences.measures,
        k.ingredients[0],
      ),
      quantity(3, "cup"),
    );
  }
});

test("a supplied flour rate immediately reconciles existing recipes and stock without rewrites", () => {
  const k = kitchen();
  k.pantry = [
    {
      ingredientId: "flour",
      mode: "measured",
      quantities: [quantity(50, "g")],
    },
  ];
  k.checked = ["flour:cup"];
  const stored = structuredClone({
    recipes: k.recipes,
    pantry: k.pantry,
    selection: k.selection,
  });
  replaceIngredient(
    k,
    withIngredientRate(k.ingredients[0], { from: "cup", to: "g", factor: 125 }),
  );
  const row = shopping(k).rows[0];
  assert.equal(row.required, 125);
  assert.equal(row.available, 50);
  assert.equal(row.shortage, 75);
  assert.equal(shopping(k).issues.length, 0);
  assert.ok(k.checked.includes("flour:cup"));
  assert.ok(k.checked.includes("flour:g"));
  assert.deepEqual(
    { recipes: k.recipes, pantry: k.pantry, selection: k.selection },
    stored,
  );
  assert.deepEqual(
    calculationQuantity(
      quantity(2, "cup"),
      k.preferences.measures,
      false,
      k.ingredients[0],
    ),
    { amount: 250, unit: "g" },
  );
  assert.equal(leftovers(k, "flour")[0].available[0].available, 50);
  const session = {
    ...newSession(k.recipes[0]),
    scaling: {
      method: "ingredient" as const,
      ingredientId: "flour",
      target: quantity(250, "g"),
    },
  };
  assert.deepEqual(
    resolveSession(
      k.recipes[0],
      session,
      k.preferences.measures,
      k.ingredients,
    ),
    { factor: 2, portions: 4 },
  );
});

test("ml-based ingredients alone automatically use custom kitchen cups and spoons", () => {
  const k = kitchen(ingredient("milk", "ml"));
  k.pantry = [
    {
      ingredientId: "milk",
      mode: "measured",
      quantities: [quantity(100, "ml")],
    },
  ];
  assert.equal(shopping(k).rows[0].shortage, 150);
  k.preferences.measures = { cup: 240, tbsp: 20, tsp: 6 };
  assert.equal(shopping(k).rows[0].required, 240);
  assert.deepEqual(
    calculationQuantity(
      quantity(2, "tbsp"),
      k.preferences.measures,
      false,
      k.ingredients[0],
    ),
    { amount: 40, unit: "ml" },
  );
  assert.deepEqual(
    calculationQuantity(
      quantity(3, "tsp"),
      k.preferences.measures,
      false,
      k.ingredients[0],
    ),
    { amount: 18, unit: "ml" },
  );
  k.ingredients[0].defaultUnit = "g";
  assert.deepEqual(
    calculationQuantity(
      quantity(1, "cup"),
      k.preferences.measures,
      false,
      k.ingredients[0],
    ),
    { amount: 1, unit: "cup" },
  );
});

test("an existing explicit volume rate remains usable when a weight comparison is unresolved", () => {
  const k = kitchen(
    withIngredientRate(ingredient(), { from: "cup", to: "ml", factor: 240 }),
  );
  k.pantry = [
    {
      ingredientId: "flour",
      mode: "measured",
      quantities: [quantity(100, "ml")],
    },
  ];
  const row = shopping(k).rows[0];
  assert.equal(row.unit, "ml");
  assert.equal(row.required, 240);
  assert.equal(row.available, 100);
  assert.equal(row.shortage, 140);
  assert.ok(shopping(k).issues.some((i) => i.code === "missing-definition"));
});

test("a reusable rate applies immediately to every existing source quantity", () => {
  const k = kitchen(
    withIngredientRate(ingredient(), { from: "cup", to: "g", factor: 125 }),
  );
  const before = structuredClone(k.recipes);
  assert.equal(shopping(k).rows[0].required, 125);
  k.ingredients[0] = withIngredientRate(k.ingredients[0], {
    from: "cup",
    to: "g",
    factor: 130,
  });
  assert.equal(shopping(k).rows[0].required, 130);
  assert.deepEqual(k.recipes, before);
  assert.deepEqual(
    conversionTo(
      quantity(260, "g"),
      "cup",
      k.ingredients[0],
      k.preferences.measures,
    ),
    quantity(2, "cup"),
  );
});

test("count-to-weight conversions are explicit and package suggestions use only a supplied usual amount", () => {
  const egg = withIngredientRate(
    { ...ingredient("egg", "piece"), name: "Œuf", packageAmount: 12 },
    { from: "piece", to: "g", factor: 50 },
  );
  const k = kitchen(egg, quantity(1250, "g"));
  k.pantry = [
    {
      ingredientId: "egg",
      mode: "measured",
      quantities: [quantity(1, "piece")],
    },
  ];
  const row = shopping(k).rows[0];
  assert.equal(row.required, 1250);
  assert.equal(row.available, 50);
  assert.equal(row.shortage, 1200);
  assert.equal(row.purchaseCount, 2);
  assert.equal(row.remaining, 0);
  k.ingredients[0].packageAmount = null;
  assert.equal(shopping(k).rows[0].purchaseCount, undefined);
  k.ingredients[0].conversionRates = [];
  assert.equal(shopping(k).rows[0].available, 0);
  assert.equal(shopping(k).rows[0].stockKnown, false);
  const flour = kitchen(
    { ...ingredient(), packageAmount: 1000 },
    quantity(1500, "g"),
  );
  flour.pantry = [
    {
      ingredientId: "flour",
      mode: "measured",
      quantities: [quantity(300, "g")],
    },
  ];
  assert.equal(shopping(flour).rows[0].purchaseCount, 2);
  assert.equal(shopping(flour).rows[0].remaining, 800);
});

test("only current units are accepted in recipes, stock, targets and unfinished drafts", () => {
  for (const unit of ["kg", "l"]) {
    const setters: ((k: any) => void)[] = [
      (k) => {
        k.recipes[0].ingredients[0].unit = unit;
      },
      (k) => {
        k.pantry = [
          {
            ingredientId: "flour",
            mode: "measured",
            quantities: [{ amount: 1, unit }],
          },
        ];
      },
      (k) => {
        k.selection[0].scaling = {
          method: "ingredient",
          ingredientId: "flour",
          target: { amount: 1, unit },
        };
      },
      (k) => {
        k.draft = {
          form: recipeToForm(k.recipes[0]),
          updatedAt: k.recipes[0].updatedAt,
        };
        k.draft.form.ingredients[0].unit = unit;
        k.draft.form.ingredients[0].amount = "1,";
      },
    ];
    for (const change of setters) {
      const raw = kitchen() as any;
      change(raw);
      const before = structuredClone(raw);
      assert.throws(() => validateKitchen(raw), /invalides/);
      assert.deepEqual(raw, before);
    }
  }
});

test("current definitions and source units survive recipe/kitchen backups and deliberate merges", () => {
  const k = kitchen(
    withIngredientRate(
      { ...ingredient(), packageAmount: 1000 },
      { from: "cup", to: "g", factor: 125 },
    ),
  );
  const file = parseBackup(JSON.stringify(recipeBackup(k, k.recipes[0])));
  assert.equal(file.data.recipes[0].ingredients[0].unit, "cup");
  assert.deepEqual(file.data.ingredients, k.ingredients);
  const whole = parseBackup(JSON.stringify(fullBackup(k)));
  assert.deepEqual(whole.data, k);
  const local = emptyKitchen();
  const merged = applyImport(
    local,
    file,
    "merge",
    importChoices(local, file.data),
    "copy",
  );
  assert.equal(merged.ingredients[0].id, "flour");
  assert.equal(merged.recipes[0].ingredients[0].unit, "cup");
  assert.deepEqual(
    merged.ingredients[0].conversionRates,
    k.ingredients[0].conversionRates,
  );
  assert.equal(
    shopping({ ...merged, selection: [newSession(merged.recipes[0], true)] })
      .rows[0].required,
    125,
  );
});

test("unfinished draft values are preserved without changing an ingredient default", () => {
  const raw = kitchen();
  raw.draft = {
    form: recipeToForm(raw.recipes[0]),
    updatedAt: raw.recipes[0].updatedAt,
  };
  raw.draft.form.ingredients[0].amount = "1,";
  const loaded = validateKitchen(raw);
  assert.equal(loaded.draft!.form.ingredients[0].amount, "1,");
  assert.equal(loaded.ingredients[0].defaultUnit, "g");
});
