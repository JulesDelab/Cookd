import test from "node:test";
import assert from "node:assert/strict";
import { recoverRecipes } from "../src/domain/recovery";
import { validateKitchen } from "../src/domain/backup";
import { defaultPreferences, newForm } from "../src/domain/model";
import { DATA_VERSION } from "../src/version";
import { fixture } from "./fixtures";

test("recovery examines each recipe and draft despite an invalid overall kitchen", () => {
  const raw = fixture() as any;

  raw.preferences = "invalid settings";
  raw.recipes = [
    { ...raw.recipes[0], title: "Crêpes — recette complète" },
    null,
    {
      title: "Recette partielle",
      portions: "1,",
      ingredients: [
        null,
        { ingredientId: "absent", amount: 0.03, unit: "tsp" },
      ],
      steps: [null],
      notes: "Une note à conserver.",
    },
    42,
    { ...raw.recipes[1], title: "Brouillon sauvegardé", status: "draft" },
    {},
  ];
  raw.draft = {
    form: { ...newForm(), title: "Brouillon en cours", portions: "2,00" },
  };
  const original = structuredClone(raw);
  assert.throws(() => validateKitchen(raw));
  const recovery = recoverRecipes(raw);
  assert.deepEqual(
    recovery.recipes.map((r) => r.title),
    [
      "Crêpes — recette complète",
      "Recette partielle",
      "Brouillon sauvegardé",
      "Brouillon en cours",
    ],
  );
  assert.equal(recovery.skipped, 3);
  assert.equal(recovery.recipes[2].draft, true);
  assert.equal(recovery.recipes[3].draft, true);
  assert.match(recovery.recipes[1].text, /Portions : 1,/);
  assert.match(recovery.recipes[1].text, /0\.03 c\. à thé/);
  assert.match(recovery.recipes[1].text, /Nom d’ingrédient manquant/);
  assert.match(recovery.recipes[1].text, /Étape illisible/);
  assert.deepEqual(raw, original);
});

test("text recovery includes all recipe fields with original wording and full precision", () => {
  const raw = fixture() as any;
  const r = raw.recipes[0];
  raw.recipes = [r];
  r.title = "Crêpes de maman";
  r.portions = 1.27;
  r.description = "Description d’origine.";
  r.ingredients[0].amount = 1.27;
  r.ingredients[0].unit = "cup";
  r.source = "Cahier de famille — page 181";
  r.notes = "Conserver 30 min, puis servir !";
  r.steps = [
    {
      id: "raw",
      text: "Versez 0,123 l, puis ajoutez le sucre. <b>Texte littéral</b>",
    },
    {
      id: "cooking",
      text: "Cuire à 181.123456789 °C pendant 3.123456789 min.",
    },
  ];
  raw.preferences.rounding = {
    quantityIncrement: 50,
    temperatureIncrement: 25,
  };
  raw.preferences.temperatureDisplay = "F";
  const recovered = recoverRecipes(raw).recipes[0];
  for (const text of [
    r.title,
    r.description,
    r.source,
    r.notes,
    r.steps[0].text,
    "Portions : 1.27",
    "Cheddar : 1.27 tasse",
    "Cuire à 181.123456789 °C pendant 3.123456789 min.",
  ])
    assert.ok(recovered.text.includes(text), text);
  assert.doesNotMatch(recovered.text, /1,3|°F|≈/);
  assert.ok(recovered.filename.endsWith(".txt"));
  assert.doesNotMatch(recovered.filename, /\.json$/);
});

test("raw draft values, zero and unknown quantities remain distinct", () => {
  const form = newForm() as any;
  form.title = "Brouillon";
  form.portions = "1,00";
  form.ingredients = [
    { name: "Lait", amount: "0,0300", unit: "cup" },
    { name: "Eau", amount: 0, unit: "ml" },
    { name: "Sel", amount: null, unit: "g" },
    { name: "Poivre", kind: "taste", amount: null, unit: "g" },
  ];
  form.steps = [{ id: "draft-cooking", text: "Chauffer à 1, °C" }];
  const recovered = recoverRecipes({
    schemaVersion: DATA_VERSION,
    ingredients: ["Lait", "Eau", "Sel", "Poivre"].map((name) => ({
      id: name,
      name,
    })),
    draft: {
      form: {
        ...form,
        ingredients: form.ingredients.map((line: { name: string }) => ({
          ...line,
          ingredientId: line.name,
        })),
      },
    },
  }).recipes[0];
  assert.match(recovered.text, /Portions : 1,00/);
  assert.match(recovered.text, /Lait : 0,0300 tasse/);
  assert.match(recovered.text, /Eau : 0 ml/);
  assert.match(recovered.text, /Sel : \[Quantité manquante\] g/);
  assert.match(recovered.text, /Poivre : Au goût/);
  assert.match(recovered.text, /Chauffer à 1, °C/);
});

test("missing sections and ambiguous ingredient names are marked without guessing", () => {
  const raw = {
    schemaVersion: DATA_VERSION,
    ingredients: [
      { id: "x", name: "Farine" },
      null,
      { id: "x", name: "Sucre" },
    ],
    recipes: [
      {
        title: "Incomplète",
        ingredients: [
          { ingredientId: "x", amount: 2, unit: "pincée" },
          { ingredientId: "missing", amount: 1 },
        ],
      },
    ],
  };
  const text = recoverRecipes(raw).recipes[0].text;
  assert.match(text, /Farine \/ Sucre \[nom à vérifier\]/);
  assert.match(text, /pincée \[unité non reconnue\]/);
  assert.match(text, /Nom d’ingrédient manquant/);
  assert.match(text, /Unité manquante/);
  assert.match(text, /Portions manquantes/);
  assert.match(text, /Préparation manquante ou illisible/);
  assert.match(text, /Source non renseignée/);
  assert.match(text, /Notes non renseignées/);
});

test("one unreadable record does not block the following readable recipe", () => {
  const broken = Object.defineProperty({}, "title", {
    get() {
      throw new Error("broken record");
    },
  });
  const result = recoverRecipes({
    schemaVersion: DATA_VERSION,
    recipes: [
      broken,
      {
        title: "Recette suivante",
        steps: [{ id: "step", text: "Mélanger 5 min." }],
      },
    ],
  });
  assert.equal(result.skipped, 1);
  assert.equal(result.recipes.length, 1);
  assert.match(result.recipes[0].text, /Mélanger 5 min\./);
});

test("empty unreadable data creates no fabricated recipes and safe filenames stay text-only", () => {
  for (const raw of [
    undefined,
    null,
    42,
    "broken",
    {},
    { recipes: [{}, null, "broken"] },
    { draft: { form: newForm() } },
  ])
    assert.equal(recoverRecipes(raw).recipes.length, 0);
  const r = recoverRecipes({
    schemaVersion: DATA_VERSION,
    recipes: [
      { title: '../CON: <script>"text"/x\\y\n?*', notes: "Texte conservé." },
    ],
  }).recipes[0];
  assert.doesNotMatch(r.filename, /[<>:"/\\|?*\u0000-\u001f]/);
  assert.match(r.filename, /^recette-1-.*\.txt$/);
  assert.ok(r.text.includes('../CON: <script>"text"/x\\y\n?*'));
});

test("strict loading preserves valid settings and unknown quantities without mutating data", () => {
  const raw = fixture();
  raw.preferences.measures = { cup: 240, tbsp: 20, tsp: 6 };
  raw.preferences.temperatureDisplay = "F";
  raw.preferences.subtractPantry = false;
  raw.recipes[0].status = "draft";
  raw.recipes[0].ingredients[0].amount = null;
  const before = structuredClone(raw);
  assert.deepEqual(validateKitchen(raw), before);
  assert.deepEqual(raw, before);
  for (const preferences of [
    undefined,
    null,
    {},
    { ...defaultPreferences(), temperatureDisplay: "entered" },
  ]) {
    const broken = { ...raw, preferences };
    assert.throws(() => validateKitchen(broken));
    assert.equal(recoverRecipes(broken).recipes.length, raw.recipes.length);
  }
});

test("recovery reads only current-format kitchens and never reads structured parts or string steps", () => {
  for (const schemaVersion of [undefined, 1, 2, 3, 4, 999]) {
    const raw = { ...fixture(), schemaVersion };
    assert.deepEqual(recoverRecipes(raw), { recipes: [], skipped: 0 });
  }
  const raw = {
    schemaVersion: DATA_VERSION,
    recipes: [
      {
        title: "Current partial record",
        steps: [
          { id: "current", text: "Current plain text" },
          {
            id: "old",
            kind: "structured",
            parts: [{ type: "text", text: "DO NOT READ PARTS" }],
          },
          "DO NOT READ STRING STEP",
        ],
      },
    ],
  };
  const text = recoverRecipes(raw).recipes[0].text;
  assert.match(text, /Current plain text/);
  assert.doesNotMatch(text, /DO NOT READ/);
});
