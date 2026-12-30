import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { IngredientEditor } from "../src/ui/IngredientPicker";
import { ingredientNameMatches } from "../src/ui/IngredientNameInput";
import {
  type Ingredient,
  type Quantity,
  type Unit,
  emptyKitchen,
  recipeToForm,
  units,
} from "../src/domain/model";
import { fullBackup } from "../src/domain/backup";
import { validateKitchen } from "../src/domain/validation";
import {
  calculationQuantity,
  conversionTo,
  withIngredientRate,
  combineQuantities,
} from "../src/domain/units";
import { newSession, resolveSession } from "../src/domain/sessions";
import { matches, ingredientErrors } from "../src/domain/ingredients";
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
  k.selection = [newSession(k.recipes[0])];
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

test("ingredient autocomplete shows exact and prefix matches before fuzzy matches", () => {
  const names = ["Lait", "Aubergine", "A", "Avocat"];
  const ingredients = names.map((name) => ({ ...ingredient(name), name }));
  assert.deepEqual(
    ingredientNameMatches("À", ingredients).map(({ name }) => name),
    ["A", "Aubergine", "Avocat", "Lait"],
  );

  const manyPrefixes = [
    "Ail",
    "Amande",
    "Aneth",
    "Anis",
    "Arachide",
    "Artichaut",
    "Aubergine",
  ];
  assert.deepEqual(
    ingredientNameMatches(
      "a",
      manyPrefixes.map((name) => ({ ...ingredient(name), name })),
    ).map(({ name }) => name),
    manyPrefixes,
  );
});

test("g and count ingredients require explicit cup or spoon rates and keep native totals", () => {
  for (const unit of ["g", "piece"] as const) {
    const definition = ingredient("flour", unit);
    assert.deepEqual(conversionTo(quantity(1, "cup"), unit, definition), {
      error: "missing-definition",
      unit: "cup",
    });
    assert.deepEqual(
      combineQuantities(
        [quantity(1, "cup"), quantity(2, "cup")],
        undefined,
        definition,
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
  k.ingredients[0] = withIngredientRate(k.ingredients[0], {
    from: "cup",
    to: "g",
    factor: 125,
  });
  assert.deepEqual(k.checked, ["flour:cup"]);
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
  k.preferences.measures = { cup: 240, tbsp: 20, tsp: 6 };
  assert.deepEqual(
    calculationQuantity(
      quantity(1, "cup"),
      k.preferences.measures,
      false,
      k.ingredients[0],
    ),
    { amount: 240, unit: "ml" },
  );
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

test("an explicit volume rate remains usable when a weight comparison is unresolved", () => {
  const definition = withIngredientRate(ingredient(), {
    from: "cup",
    to: "ml",
    factor: 240,
  });
  assert.deepEqual(
    conversionTo(quantity(1, "cup"), "ml", definition),
    quantity(240, "ml"),
  );
  assert.deepEqual(conversionTo(quantity(1, "cup"), "g", definition), {
    error: "missing-definition",
    unit: "cup",
  });
});

test("a reusable rate applies immediately to every existing source quantity", () => {
  const k = kitchen(
    withIngredientRate(ingredient(), { from: "cup", to: "g", factor: 125 }),
  );
  const before = structuredClone(k.recipes);
  assert.deepEqual(
    conversionTo(k.recipes[0].ingredients[0], "g", k.ingredients[0]),
    quantity(125, "g"),
  );
  k.ingredients[0] = withIngredientRate(k.ingredients[0], {
    from: "cup",
    to: "g",
    factor: 130,
  });
  assert.deepEqual(
    conversionTo(k.recipes[0].ingredients[0], "g", k.ingredients[0]),
    quantity(130, "g"),
  );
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

test("package-to-weight conversions use an explicit package amount and count-to-weight rate", () => {
  const egg = withIngredientRate(
    { ...ingredient("egg", "piece"), name: "Œuf", packageAmount: 12 },
    { from: "piece", to: "g", factor: 50 },
  );
  assert.deepEqual(
    conversionTo(quantity(2, "package"), "g", egg),
    quantity(1200, "g"),
  );
  for (const definition of [
    { ...egg, packageAmount: null },
    { ...egg, conversionRates: [] },
  ]) {
    assert.deepEqual(conversionTo(quantity(2, "package"), "g", definition), {
      error: "missing-definition",
      unit: "package",
    });
  }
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

test("the rescue export preserves ingredient definitions and source units", () => {
  const k = kitchen(
    withIngredientRate(
      { ...ingredient(), packageAmount: 1000 },
      { from: "cup", to: "g", factor: 125 },
    ),
  );
  const backup = JSON.parse(JSON.stringify(fullBackup(k)));
  assert.deepEqual(backup.data, k);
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
