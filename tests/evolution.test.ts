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
  stepComplete,
  type Ingredient,
  type Quantity,
  type Step,
} from "../src/domain/model";
import {
  captureConversion,
  convertQuantity,
  combineQuantities,
  samePackageDefinition,
} from "../src/domain/units";
import {
  newSession,
  resolveSession,
  scalingToForm,
  updateSessionInput,
} from "../src/domain/sessions";
import { shopping, leftovers } from "../src/domain/shopping";
import {
  cookingStep,
  insertField,
  numericStep,
  removePart,
  stepText,
  convertTemperature,
  ovenSetting,
} from "../src/domain/instructions";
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
  form.cardInstructionStepId = form.steps[0].id;
  const before = structuredClone(form);
  const result = appendPreparationSteps(
    form,
    "Mélangez. Attendez.\r\n\r\nCuisez.",
  );
  assert.deepEqual(form, before);
  assert.deepEqual(
    result.form.steps.map((s) => (s.kind === "text" ? s.text : "")),
    ["Mélangez. Attendez.", "Cuisez."],
  );
  assert.equal(result.count, 2);
  assert.equal(result.firstStepId, result.form.steps[0].id);
  assert.equal(result.form.cardInstructionStepId, result.firstStepId);
  assert.ok(result.form.steps.every((s) => s.id !== form.steps[0].id));
  assert.equal(new Set(result.form.steps.map((s) => s.id)).size, 2);
});

test("appending reviewed preparation preserves existing instructions and recipe fields", () => {
  const form = recipeToForm(fixture().recipes[0]);
  form.steps = [
    cookingStep(),
    { id: "existing-text", kind: "text", text: "Servir." },
  ];
  form.cardInstructionStepId = form.steps[0].id;
  const before = structuredClone(form);
  const result = appendPreparationSteps(form, "Laisser refroidir.");
  assert.deepEqual(form, before);
  assert.deepEqual(result.form.steps.slice(0, 2), before.steps);
  assert.equal(result.form.cardInstructionStepId, before.cardInstructionStepId);
  assert.deepEqual({ ...result.form, steps: before.steps }, before);
});

test("invalid previews and excessive combined step counts leave the recipe unchanged", () => {
  const form = newForm();
  form.steps = Array.from({ length: 499 }, (_, n) => ({
    id: String(n),
    kind: "text",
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
  aliases: [],
  form: "as named",
  pieceWeightG: null,
  purchasePackage: {
    id: "can120",
    label: "Conserve",
    usableContent: { amount: 120, unit: "g" },
    netContent: { amount: 170, unit: "g" },
    basis: "drained",
  },
};
const stage = (): Extract<Step, { kind: "structured" }> => ({
  id: "stage",
  kind: "structured",
  parts: [
    { id: "t", type: "text", text: "Cuire pendant " },
    { id: "d", type: "duration", value: 30, unit: "min" },
    { id: "at", type: "text", text: " à " },
    { id: "temp", type: "temperature", value: 450, unit: "F" },
  ],
});

test("150 g for two portions scales to 300 g and four portions, independently of another session", () => {
  const k = fixture();
  k.recipes[0].ingredients[0].amount = 150;
  k.recipes[1].ingredients[0].amount = 0.2;
  k.ingredients[0].purchasePackage!.usableContent!.amount = 500;
  const anchor = k.ingredients[0].id;
  k.selection = [
    {
      ...newSession(k.recipes[0], true),
      scaling: {
        method: "ingredient",
        ingredientId: anchor,
        target: { amount: 300, unit: "g", conversionSnapshot: null },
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
test("half-can snapshots use drained contents, survive changes, and never use net weight implicitly", () => {
  const i = structuredClone(tuna),
    measures = emptyKitchen().preferences.measures;
  const q: Quantity = {
    amount: 0.5,
    unit: "package",
    conversionSnapshot: captureConversion("package", i, measures),
  };
  assert.deepEqual(convertQuantity(q), { amount: 60, unit: "g" });
  i.purchasePackage!.usableContent!.amount = 140;
  assert.deepEqual(convertQuantity(q), { amount: 60, unit: "g" });
  assert.equal(q.conversionSnapshot?.package?.netContent?.amount, 170);
  i.purchasePackage!.usableContent = null;
  assert.equal(captureConversion("package", i, measures), null);
  assert.ok("error" in convertQuantity({ ...q, conversionSnapshot: null }));
});
test("piece and household definitions are captured, not looked up again", () => {
  const i = { ...tuna, pieceWeightG: 50 },
    measures = { cup: 240, tbsp: 15, tsp: 5 };
  const q: Quantity = {
    amount: 2,
    unit: "piece",
    conversionSnapshot: captureConversion("piece", i, measures),
  };
  const cup: Quantity = {
    amount: 1,
    unit: "cup",
    conversionSnapshot: captureConversion("cup", i, measures),
  };
  i.pieceWeightG = 80;
  measures.cup = 250;
  assert.deepEqual(convertQuantity(q), { amount: 100, unit: "g" });
  assert.deepEqual(convertQuantity(cup), { amount: 240, unit: "ml" });
  assert.deepEqual(convertQuantity({ ...q, conversionSnapshot: null }), {
    amount: 2,
    unit: "piece",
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
        { amount: 50, unit: "g", conversionSnapshot: null },
        { amount: 0.025, unit: "kg", conversionSnapshot: null },
        { amount: 5, unit: "ml", conversionSnapshot: null },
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
test("whole pieces can be suggested when explicit piece weights produce mass requirements", () => {
  const k = fixture();
  k.ingredients[0].purchasePackage = null;
  k.ingredients[0].pieceWeightG = 60;
  k.selection = [selected()];
  assert.equal(shopping(k).rows[0].purchaseCount, 2);
  assert.equal(shopping(k).rows[0].remaining, 20);
  assert.equal(k.recipes[0].ingredients[0].amount, 100);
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
test("ingredient anchors reject duplicates, qualitative quantities, missing definitions and incompatible targets", () => {
  const k = fixture(),
    r = k.recipes[0];
  const s = {
    ...selected(),
    scaling: {
      method: "ingredient" as const,
      ingredientId: k.ingredients[0].id,
      target: { amount: 300, unit: "ml" as const, conversionSnapshot: null },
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
  assert.deepEqual(resolveSession(r, s), { error: "missing-definition" });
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
    aliases: [],
    purchasePackage: null,
  };
  k.ingredients.push(spice);
  r.ingredients.push({
    id: "taste",
    ingredientId: spice.id,
    kind: "taste",
    amount: null,
    unit: "g",
    conversionSnapshot: null,
  });
  k.selection = [
    {
      ...selected(),
      scaling: {
        method: "ingredient",
        ingredientId: k.ingredients[0].id,
        target: { amount: 300, unit: "g", conversionSnapshot: null },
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
  assert.deepEqual(
    combineQuantities([
      { amount: 100, unit: "g", conversionSnapshot: null },
      { amount: 0.05, unit: "kg", conversionSnapshot: null },
    ]),
    { amount: 150, unit: "g" },
  );
  assert.ok(
    "error" in
      combineQuantities([
        { amount: 100, unit: "g", conversionSnapshot: null },
        { amount: 50, unit: "ml", conversionSnapshot: null },
      ]),
  );
});
test("structured instructions round-trip with original source values, IDs, raw drafts and card references", () => {
  const k = fixture();
  k.recipes[0].steps = [stage()];
  k.recipes[0].cardInstructionStepId = "stage";
  const form = recipeToForm(k.recipes[0]);
  assert.equal(form.steps[0].id, "stage");
  assert.deepEqual(formToRecipe(form, "ready").steps, k.recipes[0].steps);
  if (
    form.steps[0].kind === "structured" &&
    form.steps[0].parts[1].type === "duration"
  )
    form.steps[0].parts[1].value = "1,";
  k.draft = { form, updatedAt: k.recipes[0].updatedAt };
  assert.deepEqual(parseBackup(JSON.stringify(fullBackup(k))).data, k);
  assert.equal(
    stepText(k.recipes[0].steps[0]),
    "Cuire pendant 30 min à 450 °F",
  );
});
test("display conversion and oven rounding do not mutate source temperature", () => {
  const s = stage(),
    before = structuredClone(s);
  assert.ok(Math.abs(convertTemperature(450, "F", "C") - 232.222222222) < 1e-8);
  assert.equal(ovenSetting(convertTemperature(450, "F", "C"), "C"), 230);
  assert.match(stepText(s, "C"), /232,2 °C \(conversion\)/);
  for (let n = 0; n < 20; n++) {
    stepText(s, "C");
    stepText(s, "F");
  }
  assert.deepEqual(s, before);
});
test("blank cooking fields are incomplete; zero temperature is valid and no total duration is inferred", () => {
  const blank = numericStep(cookingStep());
  assert.equal(stepComplete(blank), false);
  assert.match(stepText(blank), /durée à préciser/);
  assert.match(stepText(blank), /température à préciser/);
  assert.equal(
    stepComplete({
      id: "zero",
      kind: "structured",
      parts: [{ id: "zero-t", type: "temperature", value: 0, unit: "C" }],
    }),
    true,
  );
  const k = fixture();
  k.recipes[0].steps = [
    stage(),
    {
      ...stage(),
      id: "stage2",
      parts: [{ id: "other", type: "duration", value: 20, unit: "min" }],
    },
  ];
  k.selection = [selected("recipe-a", 4)];
  const before = structuredClone(k.recipes[0].steps);
  shopping(k);
  assert.deepEqual(k.recipes[0].steps, before);
});
test("fields insert at start, middle and end of custom text and can become ordinary text", () => {
  for (const offset of [0, 3, 6]) {
    const original: Step<string> = {
      id: "custom",
      kind: "text",
      text: "abcdef",
    };
    const s = insertField(original, "duration", { partId: "custom", offset });
    assert.equal(s.kind, "structured");
    if (s.kind !== "structured") continue;
    assert.equal(s.parts.length, 3);
    const field = s.parts.find((p) => p.type === "duration")!;
    if (field.type === "duration") field.value = "30";
    assert.equal(
      stepText(numericStep(s)),
      "abcdef".slice(0, offset) + "30 min" + "abcdef".slice(offset),
    );
    assert.equal(stepText(numericStep(removePart(s, field.id))), "abcdef");
    const replaced = removePart(s, field.id, true);
    assert.equal(replaced.kind, "text");
    assert.match(stepText(numericStep(replaced)), /30 min/);
  }
});
test("stage and field IDs are remapped together when copying a recipe", () => {
  const r = fixture().recipes[0];
  r.steps = [stage()];
  r.cardInstructionStepId = "stage";
  const copy = copyRecipe(r);
  assert.notEqual(copy.id, r.id);
  assert.notEqual(copy.steps[0].id, "stage");
  assert.equal(copy.cardInstructionStepId, copy.steps[0].id);
  if (copy.steps[0].kind === "structured" && r.steps[0].kind === "structured")
    assert.notEqual(copy.steps[0].parts[0].id, r.steps[0].parts[0].id);
});
test("free text and placeholder-looking content remain unchanged and never execute", () => {
  const f = newForm();
  f.steps = [
    {
      id: "literal",
      kind: "text",
      text: "  {CookTemp} <script>alert(1)</script>\npréparer  ",
    },
  ];
  assert.equal(formToRecipe(f, "draft").steps[0].kind, "text");
  assert.equal(
    stepText(formToRecipe(f, "draft").steps[0]),
    f.steps[0].kind === "text" ? f.steps[0].text : "",
  );
});
test("recipe imports preserve captured packages when reusing a conflicting local ingredient", () => {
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
      conversionSnapshot: captureConversion(
        "package",
        tuna,
        incoming.preferences.measures,
      ),
    },
  ];
  const current = emptyKitchen();
  current.ingredients = [
    {
      ...structuredClone(tuna),
      purchasePackage: {
        ...tuna.purchasePackage!,
        id: "can140",
        usableContent: { amount: 140, unit: "g" },
      },
    },
  ];
  const b = recipeBackup(incoming, incoming.recipes[0]);
  assert.equal(importChoices(current, b.data)[tuna.id], "");
  const merged = applyImport(
    current,
    b,
    "merge",
    { [tuna.id]: tuna.id },
    "keep",
  );
  assert.deepEqual(convertQuantity(merged.recipes[0].ingredients[0]), {
    amount: 60,
    unit: "g",
  });
  assert.equal(
    merged.ingredients[0].purchasePackage?.usableContent?.amount,
    140,
  );
});
test("import rejects cross-form mapping, newly merged duplicate rows and stale previews", () => {
  const current = fixture(),
    b = fullBackup(fixture());
  b.data.ingredients[0].form = "cooked";
  assert.throws(
    () =>
      applyImport(
        current,
        b,
        "merge",
        { [b.data.ingredients[0].id]: current.ingredients[0].id },
        "copy",
      ),
    /rester distinctes/,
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
    aliases: [],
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
test("invalid summary references, inconsistent conversion snapshots and duplicate fields are rejected", () => {
  const k = fixture();
  k.recipes[0].cardInstructionStepId = "missing";
  assert.throws(() => validateKitchen(k), /carte est introuvable/);
  k.recipes[0].cardInstructionStepId = null;
  k.recipes[0].steps = [stage(), stage()];
  assert.throws(() => validateKitchen(k), /Doublons/);
  k.recipes[0].steps = [stage()];
  k.recipes[0].ingredients[0] = {
    ...k.recipes[0].ingredients[0],
    unit: "package",
    conversionSnapshot: {
      sourceUnit: "package",
      factor: 170,
      baseUnit: "g",
      package: tuna.purchasePackage,
      pieceWeightG: null,
    },
  };
  assert.throws(() => validateKitchen(k), /invalides/);
});
test("only current-format backups are accepted", () => {
  for (const version of [1, 2, 4])
    assert.throws(
      () =>
        parseBackup(
          JSON.stringify({ format: "cookd-kitchen", version, data: {} }),
        ),
      /version non compatible/,
    );
  assert.equal(
    parseBackup(JSON.stringify(fullBackup(emptyKitchen()))).version,
    3,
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

test("package comparison ignores JSON property order but detects changed contents", () => {
  const p = tuna.purchasePackage!;
  const reordered = {
    basis: p.basis,
    usableContent: p.usableContent,
    netContent: p.netContent,
    label: p.label,
    id: p.id,
  };
  assert.equal(samePackageDefinition(p, reordered), true);
  assert.equal(
    samePackageDefinition(p, {
      ...reordered,
      usableContent: { amount: 140, unit: "g" },
    }),
    false,
  );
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
