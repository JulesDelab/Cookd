import test from "node:test";
import assert from "node:assert/strict";
import {
  emptyKitchen,
  newForm,
  recipeToForm,
  formToRecipe,
  recipeErrors,
  copyRecipe,
  parseAmount,
  parseNumber,
  type Ingredient,
  type Quantity,
} from "../src/domain/model";
import { convertQuantity, combineQuantities } from "../src/domain/units";
import {
  newSession,
  resolveSession,
  scalingToForm,
  updateSessionInput,
} from "../src/domain/sessions";
import { shopping, leftovers } from "../src/domain/shopping";
import {
  fullBackup,
  recipeBackup,
  parseBackup,
  validateKitchen,
  applyImport,
  importChoices,
} from "../src/domain/backup";
import { fixture, selected, stock } from "./fixtures";
import {
  parsePreparationText,
  appendPreparationSteps,
} from "../src/domain/pastedPreparation";

const crepePreparation = `## Préparation

### Préparation de la pâte

Dans un saladier, mélangez la farine, le sel et le sucre en poudre. Creusez ensuite un puits pour y casser les œufs. Mélangez en effectuant des cercles du centre vers l’extérieur. Versez ensuite le lait petit à petit, puis ajoutez le sucre vanillé. Laissez reposer 30 min.`;

test("pasted crêpe preparation becomes five sentences without splitting puis", () => {
  assert.deepEqual(parsePreparationText(crepePreparation), [
    "Dans un saladier, mélangez la farine, le sel et le sucre en poudre.",
    "Creusez ensuite un puits pour y casser les œufs.",
    "Mélangez en effectuant des cercles du centre vers l’extérieur.",
    "Versez ensuite le lait petit à petit, puis ajoutez le sucre vanillé.",
    "Laissez reposer 30 min.",
  ]);
});

test("pasted Markdown sections and list items preserve their instruction boundaries", () => {
  assert.deepEqual(
    parsePreparationText(
      `## Préparation\r\n\r\n- **1 :**\r\n  ### Pâte\r\n  Mélangez **la farine**\r\n  et le lait. Laissez reposer.\r\n- **2 :**\r\n  ### Cuisson\r\n  Cuisez *doucement*\r\n- **3 :**\r\n  ### Service\r\n  Servez __chaud__`,
    ),
    [
      "Mélangez la farine et le lait.",
      "Laissez reposer.",
      "Cuisez doucement",
      "Servez chaud",
    ],
  );
  assert.deepEqual(
    parsePreparationText(
      "Instructions :\n1. Mélangez\n2) Versez\n• Cuisez\n+ Servez",
    ),
    ["Mélangez", "Versez", "Cuisez", "Servez"],
  );
});

test("pasted quantities, abbreviations, heat and qualified durations stay in context", () => {
  assert.deepEqual(
    parsePreparationText(
      "Ajoutez 1.5 c. à soupe de sucre et 1,5 g de sel. Mélangez. Cuisez à 180\u00a0°C pendant 3\u202fmin de chaque côté. Chauffez à feu vif.",
    ),
    [
      "Ajoutez 1.5 c. à soupe de sucre et 1,5 g de sel.",
      "Mélangez.",
      "Cuisez à 180 °C pendant 3 min de chaque côté.",
      "Chauffez à feu vif.",
    ],
  );
});

test("Markdown cleanup preserves literal arithmetic and underscores in words", () => {
  assert.deepEqual(
    parsePreparationText(
      "* * *\n_ _ _\n- - -\n\nMultipliez 2 * 3 * 4. Gardez beurre_doux et pâte_à_crêpes. Servez _chaud_.",
    ),
    [
      "Multipliez 2 * 3 * 4.",
      "Gardez beurre_doux et pâte_à_crêpes.",
      "Servez chaud.",
    ],
  );
});

test("only recognizable pasted headings are discarded and HTML stays literal", () => {
  assert.deepEqual(
    parsePreparationText(
      "Préparation\nÉtapes :\nInstructions\nTitre Markdown\n---\n\nPréparation de la sauce\n\nMélangez sans attendre\n\n<script>alert(1)</script>",
    ),
    [
      "Préparation de la sauce",
      "Mélangez sans attendre",
      "<script>alert(1)</script>",
    ],
  );
  for (const input of [
    "",
    " \n\t",
    "## Préparation\n### Pâte\n**\n---\n1 :\n- **2 :**",
  ])
    assert.throws(() => parsePreparationText(input), /Aucune étape/);
});

test("pasted content is rejected at limits rather than truncated", () => {
  assert.equal(parsePreparationText("a".repeat(20000))[0].length, 20000);
  assert.throws(() => parsePreparationText("a".repeat(20001)), /20 000/);
  assert.equal(
    parsePreparationText(
      Array.from({ length: 500 }, () => "- Mélangez").join("\n"),
    ).length,
    500,
  );
  assert.throws(
    () =>
      parsePreparationText(
        Array.from({ length: 501 }, () => "- Mélangez").join("\n"),
      ),
    /500/,
  );
  assert.throws(
    () => appendPreparationSteps(newForm(), "a".repeat(20001)),
    /20 000/,
  );
});

test("missing sentence segmentation gives a recoverable error", () => {
  const descriptor = Object.getOwnPropertyDescriptor(Intl, "Segmenter")!;
  Object.defineProperty(Intl, "Segmenter", { ...descriptor, value: undefined });
  try {
    assert.throws(
      () => parsePreparationText("Mélangez. Cuisez."),
      /Votre texte est conservé/,
    );
  } finally {
    Object.defineProperty(Intl, "Segmenter", descriptor);
  }
});

test("edited preview lines replace a blank starter without being segmented again", () => {
  const form = newForm();
  const before = structuredClone(form);
  const result = appendPreparationSteps(
    form,
    "Mélangez. Attendez.\r\n\r\nCuisez.",
  );
  assert.deepEqual(form, before);
  assert.deepEqual(
    result.form.steps.map((s) => s.text),
    ["Mélangez. Attendez.", "Cuisez."],
  );
  assert.equal(result.count, 2);
  assert.equal(result.firstStepId, result.form.steps[0].id);
  assert.ok(result.form.steps.every((s) => s.id !== form.steps[0].id));
  assert.equal(new Set(result.form.steps.map((s) => s.id)).size, 2);
});

test("appending reviewed preparation preserves existing instructions and recipe fields", () => {
  const form = recipeToForm(fixture().recipes[0]);
  form.steps = [
    { id: "cooking", text: "Cuire 20 min à 180C." },
    { id: "existing-text", text: "Servir." },
  ];
  const before = structuredClone(form);
  const result = appendPreparationSteps(form, "Laisser refroidir.");
  assert.deepEqual(form, before);
  assert.deepEqual(result.form.steps.slice(0, 2), before.steps);
  assert.deepEqual({ ...result.form, steps: before.steps }, before);
});

test("invalid previews and excessive combined step counts leave the recipe unchanged", () => {
  const form = newForm();
  form.steps = Array.from({ length: 499 }, (_, n) => ({
    id: String(n),
    text: "Cuire.",
  }));
  const before = structuredClone(form);
  assert.throws(() => appendPreparationSteps(form, " \n\r\n"), /Aucune étape/);
  assert.throws(() => appendPreparationSteps(form, "Remuer.\nServir."), /500/);
  assert.deepEqual(form, before);
  assert.equal(appendPreparationSteps(form, "Servir.").form.steps.length, 500);
});

test("pasted preparation survives recipe and draft backup round trips in the current format", () => {
  const kitchen = fixture();
  const result = appendPreparationSteps(
    recipeToForm(kitchen.recipes[0]),
    parsePreparationText(crepePreparation).join("\n"),
  );
  kitchen.draft = { form: result.form, updatedAt: new Date().toISOString() };
  assert.deepEqual(
    parseBackup(JSON.stringify(fullBackup(kitchen))).data.draft?.form,
    result.form,
  );
  const recipe = formToRecipe(result.form, "ready");
  kitchen.recipes[0] = recipe;
  assert.deepEqual(
    parseBackup(JSON.stringify(recipeBackup(kitchen, recipe))).data.recipes[0],
    recipe,
  );
});

const tuna: Ingredient = {
  id: "tuna",
  name: "Thon égoutté",
  defaultUnit: "g",
  packageAmount: 120,
  conversionRates: [],
};

test("150 g for two portions scales to 300 g and four portions, independently of another session", () => {
  const k = fixture();
  k.recipes[0].ingredients[0].amount = 150;
  k.recipes[1].ingredients[0].amount = 200;
  k.ingredients[0].packageAmount = 500;
  const anchor = k.ingredients[0].id;
  k.selection = [
    {
      ...newSession(k.recipes[0], true),
      scaling: {
        method: "ingredient",
        ingredientId: anchor,
        target: { amount: 300, unit: "g" },
      },
    },
    selected("recipe-b", 2),
  ];
  k.pantry = [stock(350)];
  const original = structuredClone(k);
  assert.deepEqual(resolveSession(k.recipes[0], k.selection[0]), {
    factor: 2,
    portions: 4,
  });
  const row = shopping(k).rows[0];
  assert.equal(row.required, 500);
  assert.equal(row.available, 350);
  assert.equal(row.shortage, 150);
  assert.equal(row.purchaseCount, 1);
  assert.equal(row.remaining, 350);
  assert.deepEqual(k, original);
  assert.deepEqual(shopping(k), shopping(k));
});
test("cooking-only sessions do not enter groceries until explicitly included", () => {
  const k = fixture();
  k.selection = [newSession(k.recipes[0])];
  assert.equal(shopping(k).rows.length, 0);
  k.selection[0].includedInShopping = true;
  assert.equal(shopping(k).rows[0].required, 100);
});
test("package quantities use the current usable package amount without changing source quantities", () => {
  const i = structuredClone(tuna),
    measures = emptyKitchen().preferences.measures;
  const q: Quantity = { amount: 0.5, unit: "package" };
  assert.deepEqual(convertQuantity(q, false, measures, i), {
    amount: 60,
    unit: "g",
  });
  i.packageAmount = 140;
  assert.deepEqual(convertQuantity(q, false, measures, i), {
    amount: 70,
    unit: "g",
  });
  assert.deepEqual(q, { amount: 0.5, unit: "package" });
  i.packageAmount = null;
  assert.ok("error" in convertQuantity(q, false, measures, i));
});
test("piece and household conversions use current ingredient rates and kitchen measures", () => {
  const i: Ingredient = {
    ...tuna,
    conversionRates: [{ from: "piece", to: "g", factor: 50 }],
  };
  const measures = { cup: 240, tbsp: 15, tsp: 5 };
  const q: Quantity = { amount: 2, unit: "piece" };
  assert.deepEqual(convertQuantity(q, false, measures, i), {
    amount: 100,
    unit: "g",
  });
  i.conversionRates[0].factor = 80;
  assert.deepEqual(convertQuantity(q, false, measures, i), {
    amount: 160,
    unit: "g",
  });
  const milk: Ingredient = { ...i, defaultUnit: "ml", conversionRates: [] };
  const cup: Quantity = { amount: 1, unit: "cup" };
  assert.deepEqual(convertQuantity(cup, false, measures, milk), {
    amount: 240,
    unit: "ml",
  });
  measures.cup = 250;
  assert.deepEqual(convertQuantity(cup, false, measures, milk), {
    amount: 250,
    unit: "ml",
  });
});
test("zero, unknown and availability stock remain distinct", () => {
  const k = fixture();
  k.selection = [selected()];
  for (const availability of ["available", "low", "unknown"] as const) {
    k.pantry = [
      { ingredientId: k.ingredients[0].id, mode: "availability", availability },
    ];
    assert.equal(shopping(k).rows[0].stockKnown, false);
    assert.equal(shopping(k).rows[0].shortage, 100);
    assert.equal(leftovers(k, k.ingredients[0].id)[0].complete, false);
  }
  k.pantry = [stock(null)];
  assert.equal(shopping(k).rows[0].stockKnown, false);
  k.pantry = [];
  assert.equal(shopping(k).rows[0].stockKnown, false);
  k.pantry = [stock(0)];
  assert.equal(shopping(k).rows[0].stockKnown, true);
  assert.doesNotThrow(() => validateKitchen(k));
  k.pantry = [
    {
      ingredientId: k.ingredients[0].id,
      mode: "availability",
      availability: "unavailable",
    },
  ];
  assert.equal(shopping(k).rows[0].stockKnown, true);
});
test("multiple measured stock entries are summed once and incompatible quantities disclosed", () => {
  const k = fixture();
  k.selection = [selected(), selected("recipe-b")];
  k.pantry = [
    {
      ingredientId: k.ingredients[0].id,
      mode: "measured",
      quantities: [
        { amount: 50, unit: "g" },
        { amount: 25, unit: "g" },
        { amount: 5, unit: "ml" },
      ],
    },
  ];
  const list = shopping(k);
  assert.equal(list.rows[0].available, 75);
  assert.equal(list.rows[0].shortage, 175);
  assert.equal(list.rows[0].stockKnown, false);
  assert.ok(list.issues.some((i) => i.code === "incompatible-stock"));
});
test("known sufficient stock covers a requirement despite unrelated unknown quantities", () => {
  const k = fixture();
  k.selection = [selected()];
  k.pantry = [
    {
      ...stock(200),
      quantities: [...stock(200).quantities, ...stock(null, "ml").quantities],
    },
  ];
  assert.equal(shopping(k).rows[0].stockKnown, true);
  assert.equal(shopping(k).rows[0].shortage, 0);
});
test("usual packages can be suggested from an explicitly supplied counted-unit weight", () => {
  const k = fixture();
  k.ingredients[0].defaultUnit = "piece";
  k.ingredients[0].packageAmount = 1;
  k.ingredients[0].conversionRates = [{ from: "piece", to: "g", factor: 60 }];
  k.selection = [selected()];
  assert.equal(shopping(k).rows[0].purchaseCount, 2);
  assert.equal(shopping(k).rows[0].remaining, 20);
  assert.equal(k.recipes[0].ingredients[0].amount, 100);
});
test("fractions and mixed numbers are complete tokens and share the decimal quantity rules", () => {
  for (const value of ["1/2", "½", "1 ⁄ 2", "0,5"])
    assert.equal(parseAmount(value), 0.5);
  for (const value of ["1 1/2", "1½", "1 ½", "3/2"])
    assert.equal(parseAmount(value), 1.5);
  for (const value of [
    "1/",
    "1 1/",
    "/2",
    "1/0",
    "1/2/3",
    "½2",
    "1/½",
    "1/2 g",
    "1 3/2",
    "-1/2",
    "0/2",
  ]) {
    assert.equal(parseAmount(value), null, value);
  }
  assert.equal(parseNumber("0/2"), 0);
});

test("a final save requires completing a trailing decimal separator", () => {
  const k = fixture();
  const form = recipeToForm(k.recipes[0]);
  form.portions = "1,";
  form.ingredients[0].amount = "3.";
  const errors = recipeErrors(formToRecipe(form, "ready"), k.ingredients);
  assert.ok(errors.portions && errors["amount-0"]);
  assert.equal(form.portions, "1,");
  assert.equal(form.ingredients[0].amount, "3.");
});

test("recipe and scaling forms use parsed fractions with ingredient conversions", () => {
  const k = fixture();
  const form = recipeToForm(k.recipes[0]);
  form.ingredients[0].unit = "cup";
  form.ingredients[0].amount = "1 1/";
  assert.ok(
    recipeErrors(formToRecipe(form, "ready"), k.ingredients)["amount-0"],
  );
  assert.equal(form.ingredients[0].amount, "1 1/");
  form.ingredients[0].amount = "½";
  const recipe = formToRecipe(form, "ready");
  k.recipes = [recipe];
  k.ingredients[0].conversionRates = [{ from: "cup", to: "g", factor: 120 }];
  assert.equal(recipe.ingredients[0].amount, 0.5);
  assert.deepEqual(
    convertQuantity(
      recipe.ingredients[0],
      false,
      k.preferences.measures,
      k.ingredients[0],
    ),
    { amount: 60, unit: "g" },
  );
  const scale = (amount: string) =>
    updateSessionInput(
      recipe,
      selected(),
      {
        method: "ingredient",
        ingredientId: k.ingredients[0].id,
        portions: "",
        amount,
        unit: "cup",
      },
      k.preferences.measures,
      k.ingredients,
    );
  k.selection = [scale("1/")];
  assert.equal(shopping(k).issues[0].code, "incomplete-session");
  assert.equal(k.selection[0].inputDraft?.amount, "1/");
  k.selection = [scale("1 1/2")];
  assert.equal(shopping(k).rows[0].required, 180);
  k.selection = [
    updateSessionInput(recipe, selected(), {
      ...scalingToForm(selected().scaling),
      portions: "1/2",
    }),
  ];
  assert.equal(shopping(k).rows[0].required, 15);
});

test("invalid session drafts persist and suspend previous requirements instead of retaining stale totals", () => {
  const k = fixture(),
    initial = selected(),
    form = { ...scalingToForm(initial.scaling), portions: "2," };
  const good = updateSessionInput(k.recipes[0], initial, form);
  assert.equal(good.inputDraft, null);
  const invalid = updateSessionInput(k.recipes[0], good, {
    ...form,
    portions: "unfinished",
  });
  k.selection = [invalid];
  assert.equal(shopping(k).rows.length, 0);
  assert.equal(shopping(k).issues[0].code, "incomplete-session");
  assert.equal(
    parseBackup(JSON.stringify(fullBackup(k))).data.selection[0].inputDraft
      ?.portions,
    "unfinished",
  );
});
test("ingredient anchors reject invalid anchors and resolve household defaults", () => {
  const k = fixture(),
    r = k.recipes[0];
  const s = {
    ...selected(),
    scaling: {
      method: "ingredient" as const,
      ingredientId: k.ingredients[0].id,
      target: { amount: 300, unit: "ml" as const },
    },
  };
  assert.deepEqual(resolveSession(r, s), { error: "incompatible-target" });
  r.ingredients[0].kind = "taste";
  assert.deepEqual(resolveSession(r, s), { error: "qualitative-anchor" });
  r.ingredients[0].kind = "amount";
  r.ingredients.push({ ...r.ingredients[0], id: "duplicate" });
  assert.deepEqual(resolveSession(r, s), { error: "duplicate-anchor" });
  assert.ok(recipeErrors(r, k.ingredients)["ingredient-1"]);
  r.ingredients.pop();
  r.ingredients[0].unit = "cup";
  assert.deepEqual(resolveSession(r, s), { error: "incompatible-target" });
  r.ingredients = [];
  assert.deepEqual(resolveSession(r, s), { error: "missing-anchor" });
});
test("saved recipe changes recalculate an anchor and qualitative ingredients stay qualitative", () => {
  const k = fixture();
  const r = k.recipes[0];
  const spice = {
    ...k.ingredients[0],
    id: "spice",
    name: "Épice",
  };
  k.ingredients.push(spice);
  r.ingredients.push({
    id: "taste",
    ingredientId: spice.id,
    kind: "taste",
    amount: null,
    unit: "g",
  });
  k.selection = [
    {
      ...selected(),
      scaling: {
        method: "ingredient",
        ingredientId: k.ingredients[0].id,
        target: { amount: 300, unit: "g" },
      },
    },
  ];
  assert.deepEqual(resolveSession(r, k.selection[0]), {
    factor: 3,
    portions: 6,
  });
  r.ingredients[0].amount = 150;
  assert.deepEqual(resolveSession(r, k.selection[0]), {
    factor: 2,
    portions: 4,
  });
  assert.equal(shopping(k).taste.length, 1);
});
test("reviewed consolidation converts compatible amounts and rejects incompatible amounts", () => {
  const measures = emptyKitchen().preferences.measures;
  const milk: Ingredient = { ...tuna, defaultUnit: "ml", conversionRates: [] };
  assert.deepEqual(
    combineQuantities(
      [
        { amount: 1, unit: "cup" },
        { amount: 50, unit: "ml" },
      ],
      measures,
      milk,
    ),
    { amount: 1.2, unit: "cup" },
  );
  assert.deepEqual(
    combineQuantities([
      { amount: 100, unit: "g" },
      { amount: 50, unit: "g" },
    ]),
    { amount: 150, unit: "g" },
  );
  assert.ok(
    "error" in
      combineQuantities([
        { amount: 100, unit: "g" },
        { amount: 50, unit: "ml" },
      ]),
  );
});
test("free text and placeholder-looking content remain unchanged and never execute", () => {
  const f = newForm();
  f.steps = [
    {
      id: "literal",
      text: "  {CookTemp} <script>alert(1)</script>\npréparer  ",
    },
  ];
  assert.equal(formToRecipe(f, "draft").steps[0].text, f.steps[0].text);
});
test("deliberate import mapping uses local ingredient conversions while a new ingredient retains its own", () => {
  const incoming = fixture();
  incoming.ingredients = [structuredClone(tuna)];
  incoming.recipes = [incoming.recipes[0]];
  incoming.recipes[0].ingredients = [
    {
      id: "half",
      ingredientId: tuna.id,
      kind: "amount",
      amount: 0.5,
      unit: "package",
    },
  ];
  const current = emptyKitchen();
  current.ingredients = [{ ...structuredClone(tuna), packageAmount: 140 }];
  const b = recipeBackup(incoming, incoming.recipes[0]);
  assert.equal(importChoices(current, b.data)[tuna.id], "");
  const merged = applyImport(
    current,
    b,
    "merge",
    { [tuna.id]: tuna.id },
    "keep",
  );
  assert.deepEqual(
    convertQuantity(
      merged.recipes[0].ingredients[0],
      false,
      merged.preferences.measures,
      merged.ingredients[0],
    ),
    { amount: 70, unit: "g" },
  );
  assert.equal(merged.ingredients[0].packageAmount, 140);
  const distinct = applyImport(
    current,
    b,
    "merge",
    { [tuna.id]: "new" },
    "keep",
  );
  assert.equal(distinct.ingredients.length, 2);
  const target = distinct.ingredients.find(
    (i) => i.id === distinct.recipes[0].ingredients[0].ingredientId,
  )!;
  assert.deepEqual(
    convertQuantity(
      distinct.recipes[0].ingredients[0],
      false,
      distinct.preferences.measures,
      target,
    ),
    { amount: 60, unit: "g" },
  );
});
test("import allows deliberate name mapping and rejects duplicate rows and stale previews", () => {
  const current = fixture(),
    b = fullBackup(fixture());
  b.data.ingredients[0].name = "Cheddar local";
  assert.doesNotThrow(() =>
    applyImport(
      current,
      b,
      "merge",
      { [b.data.ingredients[0].id]: current.ingredients[0].id },
      "copy",
    ),
  );
  assert.throws(
    () => applyImport(current, fullBackup(current), "merge", {}, "copy", 99),
    /depuis l’aperçu/,
  );
  const source = fixture();
  const extra = {
    ...source.ingredients[0],
    id: "extra",
    name: "Autre",
  };
  source.ingredients.push(extra);
  source.recipes[0].ingredients.push({
    ...source.recipes[0].ingredients[0],
    id: "extra-row",
    ingredientId: extra.id,
  });
  assert.throws(
    () =>
      applyImport(
        current,
        fullBackup(source),
        "merge",
        {
          [extra.id]: current.ingredients[0].id,
          [current.ingredients[0].id]: current.ingredients[0].id,
        },
        "copy",
      ),
    /plusieurs quantités/,
  );
});
test("unsupported backup versions are rejected and current backups remain readable", () => {
  for (const version of [1, 2, 3, 6])
    assert.throws(
      () =>
        parseBackup(
          JSON.stringify({ format: "cookd-kitchen", version, data: {} }),
        ),
      /version non compatible/,
    );
  assert.equal(
    parseBackup(JSON.stringify(fullBackup(emptyKitchen()))).version,
    5,
  );
});
test("Canadian French decimal input preserves unknown values and distinguishes zero temperature", () => {
  assert.equal(parseAmount("1,5"), 1.5);
  assert.equal(parseAmount(""), null);
  assert.equal(parseAmount("0"), null);
  assert.equal(parseNumber("0"), 0);
  assert.equal(parseNumber("-10,5"), -10.5);
  assert.equal(parseNumber("0x10"), null);
  assert.equal(parseNumber("1,2,3"), null);
});

test("a formerly incompatible draft recalculates when the saved anchor is corrected", () => {
  const r = fixture().recipes[0],
    current = selected();
  const form = {
    ...scalingToForm(current.scaling),
    method: "ingredient" as const,
    ingredientId: r.ingredients[0].ingredientId!,
    amount: "300",
    unit: "ml" as const,
  };
  const pending = updateSessionInput(r, current, form);
  assert.deepEqual(resolveSession(r, pending), {
    error: "incompatible-target",
  });
  r.ingredients[0].unit = "ml";
  assert.deepEqual(resolveSession(r, pending), { factor: 3, portions: 6 });
});

test("copying a recipe remaps ingredient and step IDs while preserving literal preparation", () => {
  const source = fixture().recipes[0];
  source.steps = [{ id: "cooking", text: "Cuire 20 min à 350 F." }];
  const copy = copyRecipe(source);
  assert.notEqual(copy.id, source.id);
  assert.notEqual(copy.steps[0].id, source.steps[0].id);
  assert.notEqual(copy.ingredients[0].id, source.ingredients[0].id);
  assert.equal(copy.steps[0].text, source.steps[0].text);
  assert.deepEqual(Object.keys(copy.steps[0]).sort(), ["id", "text"]);
});

test("empty preparation and duplicate step IDs are rejected", () => {
  const kitchen = fixture();
  kitchen.recipes[0].steps = [{ id: "empty", text: "   " }];
  assert.ok(recipeErrors(kitchen.recipes[0], kitchen.ingredients)["step-0"]);
  kitchen.recipes[0].steps = [
    { id: "same", text: "Mélanger." },
    { id: "same", text: "Cuire." },
  ];
  assert.throws(() => validateKitchen(kitchen), /Doublons/);
});
