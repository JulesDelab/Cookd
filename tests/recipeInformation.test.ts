import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createRecipeInformationCache,
  preparationInformation,
  distinctIngredientCount,
} from "../src/domain/recipeInformation";
import {
  defaultPreferences,
  recipeToForm,
  formToRecipe,
  type Step,
} from "../src/domain/model";
import { RecipeInformation } from "../src/ui/RecipeInformation";
import { InstructionEditor } from "../src/ui/Instructions";
import { fullBackup, recipeBackup, parseBackup } from "../src/domain/backup";
import { fixture, recipeA } from "./fixtures";

const steps = (...texts: string[]): Step[] =>
  texts.map((text, i) => ({ id: String(i), text }));
const recognize = (...texts: string[]) =>
  preparationInformation(steps(...texts));
const panel = (texts: string[], preferences = defaultPreferences()) =>
  renderToStaticMarkup(
    createElement(RecipeInformation, {
      recipe: { ...recipeA, steps: steps(...texts) },
      information: {
        ...recognize(...texts),
        ingredientCount: distinctIngredientCount(recipeA),
      },
      preferences,
    }),
  );

test("recognizes minute formats with optional ordinary and nonbreaking spaces", () => {
  for (const token of [
    "20m",
    "20 m",
    "20min",
    "20 min",
    "20minutes",
    "20 minutes",
    "20\u00a0min",
    "20\u202fminutes",
  ])
    assert.deepEqual(
      recognize(`Cuire ${token}.`),
      { minutes: 20, temperature: null },
      token,
    );
  assert.equal(recognize("Cuire 2,5 min.").minutes, 2.5);
  assert.equal(recognize("Cuire 2.5m.").minutes, 2.5);
});

test("recognizes Celsius and Fahrenheit independently of degree signs and spaces", () => {
  for (const [token, value, unit] of [
    ["180C", 180, "C"],
    ["180 C", 180, "C"],
    ["180°C", 180, "C"],
    ["180 °C", 180, "C"],
    ["350F", 350, "F"],
    ["350 F", 350, "F"],
    ["350°F", 350, "F"],
    ["350 °F", 350, "F"],
    ["0 °C", 0, "C"],
    ["-18 C", -18, "C"],
    ["181,5°C", 181.5, "C"],
  ] as const)
    assert.deepEqual(recognize(`Four : ${token}.`).temperature, {
      value,
      unit,
    });
});

test("units and numbers have complete Unicode token boundaries", () => {
  for (const text of [
    "20 ml",
    "20 minutesExtra",
    "20 minimum",
    "20min2",
    "20mètres",
    "20min_",
    "20miné",
    "20min\u0301",
    "abc20min",
    "étape20m",
    "180 Carottes",
    "350 Farine",
    "180C2",
    "180Cé",
    "180C_",
    "four180C",
    "20 cm",
    "350 Fahrenheit",
    "180 Celsius",
    "12.20.5 min",
    "x180 °C",
  ])
    assert.deepEqual(
      recognize(text),
      { minutes: null, temperature: null },
      text,
    );
});

test("missing values and unsupported units do not invent information", () => {
  for (const texts of [
    [],
    [""],
    ["Mélanger puis servir."],
    ["Cuire une heure à feu doux."],
    ["20 s, 2 h, 180 K"],
    ["0 min"],
    ["-20 min"],
  ])
    assert.deepEqual(recognize(...texts), { minutes: null, temperature: null });
});

test("counts all occurrences across steps, including identical repeats", () => {
  for (const texts of [
    ["10 min puis 20 min"],
    ["20m", "20 minutes"],
    ["20 min", "30 min", "40 min"],
  ])
    assert.equal(recognize(...texts).minutes, null);
  for (const texts of [
    ["180C puis 350F"],
    ["180°C", "180 C"],
    ["180C", "200C", "220C"],
  ])
    assert.equal(recognize(...texts).temperature, null);
});

test("duration and temperature visibility remain independent across the whole recipe", () => {
  assert.deepEqual(recognize("20 min", "Four : 180C"), {
    minutes: 20,
    temperature: { value: 180, unit: "C" },
  });
  assert.deepEqual(recognize("10 min", "20 min à 180C"), {
    minutes: null,
    temperature: { value: 180, unit: "C" },
  });
  assert.deepEqual(recognize("20 min à 180C", "Puis 350F"), {
    minutes: 20,
    temperature: null,
  });
  assert.deepEqual(recognize("10min à 180C", "20min à 200C"), {
    minutes: null,
    temperature: null,
  });
  assert.doesNotMatch(panel(["10min", "20min à 180C"]), /Durée/);
  assert.match(panel(["10min", "20min à 180C"]), /Température/);
  assert.match(panel(["20min à 180C", "350F"]), /Durée/);
  assert.doesNotMatch(panel(["20min à 180C", "350F"]), />Température</);
});

test("a detected rest and chilling temperature carry neutral labels", () => {
  const html = panel(["Laisser reposer 20 minutes à 5 °C."]);
  assert.match(html, /Durée/);
  assert.match(html, /Température/);
  assert.doesNotMatch(html, /Cuisson|Four/);
});

test("recognized temperatures use preferred C/F conversion and existing rounding increments", () => {
  const preferences = defaultPreferences();
  preferences.temperatureDisplay = "F";
  assert.match(panel(["Cuire 20min à 181C"], preferences), /360 °F/);
  preferences.temperatureDisplay = "C";
  assert.match(panel(["Four à 450 F"], preferences), /230 °C/);
  const expected = ["181 °C", "180 °C", "180 °C", "175 °C"];
  for (const [i, increment] of ([1, 5, 10, 25] as const).entries()) {
    preferences.rounding.temperatureIncrement = increment;
    assert.ok(panel(["181 °C"], preferences).includes(expected[i]));
  }
});

test("ingredient count uses distinct referenced IDs, includes taste, and ignores blanks and instruction mentions", () => {
  const recipe = structuredClone(recipeA);
  const line = recipe.ingredients[0];
  recipe.ingredients = [
    line,
    { ...line, id: "duplicate" },
    { ...line, id: "taste", ingredientId: "salt", kind: "taste", amount: null },
    { ...line, id: "empty", ingredientId: null },
    { ...line, id: "blank", ingredientId: "" },
    { ...line, id: "spaces", ingredientId: "  " },
  ];
  recipe.steps = steps("Ajouter les œufs, la farine et la farine.");
  assert.equal(distinctIngredientCount(recipe), 2);
  assert.equal(distinctIngredientCount({ ingredients: [] }), 0);
});

test("panel uses stored portions and hides missing items without placeholders", () => {
  assert.match(panel([]), /Portions.*?>2</);
  const recipe = { ...recipeA, portions: null, ingredients: [], steps: [] };
  assert.equal(
    renderToStaticMarkup(
      createElement(RecipeInformation, {
        recipe,
        information: createRecipeInformationCache()([recipe]).get(recipe.id)!,
        preferences: defaultPreferences(),
      }),
    ),
    "",
  );
  const markup = panel(["20min à 180C"]);
  assert.equal((markup.match(/fill="currentColor"/g) ?? []).length, 4);
  assert.equal((markup.match(/aria-hidden="true"/g) ?? []).length, 4);
});

test("recognition and display preserve recipes, exact source text, entered units and backup round trips", () => {
  const kitchen = fixture();
  kitchen.recipes[0].steps = steps("Cuire 20m à 350 F.\nServir.");
  const before = fullBackup(kitchen);
  const recipe = kitchen.recipes[0];
  for (const temperatureDisplay of ["C", "F"] as const)
    renderToStaticMarkup(
      createElement(RecipeInformation, {
        recipe,
        information: createRecipeInformationCache()([recipe]).get(recipe.id)!,
        preferences: { ...kitchen.preferences, temperatureDisplay },
      }),
    );
  assert.deepEqual(fullBackup(kitchen), before);
  assert.deepEqual(
    formToRecipe(recipeToForm(recipe), "ready").steps,
    recipe.steps,
  );
  assert.deepEqual(
    parseBackup(JSON.stringify(recipeBackup(kitchen, recipe))).data.recipes[0],
    recipe,
  );
  assert.deepEqual(parseBackup(JSON.stringify(before)), before);
});

test("information cache reuses analysis across cloned preference and unrelated kitchen updates", () => {
  const kitchen = fixture();
  kitchen.recipes[0].steps = steps("Cuire 20 min à 181C");
  const informationForRecipes = createRecipeInformationCache();
  const first = informationForRecipes(kitchen.recipes);
  const next = structuredClone(kitchen);
  next.preferences.temperatureDisplay = "F";
  next.preferences.rounding.temperatureIncrement = 25;
  next.recipes[0].favourite = true;
  next.recipes[0].portions = 6;
  next.recipes[0].updatedAt = "2026-11-02T00:00:00.000Z";
  next.recipes[0].ingredients[0].amount = 300;
  const second = informationForRecipes(next.recipes);
  for (const recipe of next.recipes)
    assert.strictEqual(second.get(recipe.id), first.get(recipe.id));
  const recipe = next.recipes[0];
  const markup = renderToStaticMarkup(
    createElement(RecipeInformation, {
      recipe,
      information: second.get(recipe.id)!,
      preferences: next.preferences,
    }),
  );
  assert.match(markup, /350 °F/);
  assert.match(markup, /Portions.*?>6</);
  assert.deepEqual(second.get(recipe.id), {
    minutes: 20,
    temperature: { value: 181, unit: "C" },
    ingredientCount: 1,
  });
});

test("information cache refreshes only changed preparation or ingredient IDs even with unchanged timestamps", () => {
  const kitchen = fixture();
  kitchen.recipes[0].steps = steps("Cuire 20 min à 180C");
  const informationForRecipes = createRecipeInformationCache();
  const first = informationForRecipes(kitchen.recipes);
  const edited = structuredClone(kitchen.recipes);
  edited[0].steps = steps("Cuire 30 min à 350F");
  const second = informationForRecipes(edited);
  assert.notStrictEqual(second.get(edited[0].id), first.get(edited[0].id));
  assert.deepEqual(second.get(edited[0].id), {
    minutes: 30,
    temperature: { value: 350, unit: "F" },
    ingredientCount: 1,
  });
  assert.strictEqual(second.get(edited[1].id), first.get(edited[1].id));
  const moreIngredients = structuredClone(edited);
  moreIngredients[0].ingredients.push({
    ...moreIngredients[0].ingredients[0],
    id: "salt-line",
    ingredientId: "salt",
    kind: "taste",
    amount: null,
  });
  const third = informationForRecipes(moreIngredients);
  assert.equal(third.get(edited[0].id)!.ingredientCount, 2);
  assert.strictEqual(
    third.get(edited[0].id)!.temperature,
    second.get(edited[0].id)!.temperature,
  );
  const multiple = structuredClone(moreIngredients);
  multiple[0].steps.push(...steps("Encore 5min à 180C"));
  assert.deepEqual(informationForRecipes(multiple).get(edited[0].id), {
    minutes: null,
    temperature: null,
    ingredientCount: 2,
  });
});

test("information cache drops removed recipes and isolates independent libraries", () => {
  const recipes = fixture().recipes;
  const informationForRecipes = createRecipeInformationCache();
  const first = informationForRecipes(recipes);
  const otherLibrary = createRecipeInformationCache()(recipes);
  assert.notStrictEqual(
    otherLibrary.get(recipes[0].id),
    first.get(recipes[0].id),
  );
  assert.equal(informationForRecipes([recipes[1]]).has(recipes[0].id), false);
  const restored = informationForRecipes(recipes);
  assert.notStrictEqual(restored.get(recipes[0].id), first.get(recipes[0].id));
  assert.strictEqual(restored.get(recipes[1].id), first.get(recipes[1].id));
  assert.equal(informationForRecipes([]).size, 0);
});

test("preparation editor shows one plain textarea without dedicated cooking controls", () => {
  const step: Step = { id: "cooking", text: "Cuire 20,00 min à 181.12345 °F" };
  const before = structuredClone(step);
  const markup = renderToStaticMarkup(
    createElement(InstructionEditor, { step, index: 0, onChange: () => {} }),
  );
  assert.match(markup, /Cuire 20,00 min à 181.12345 °F/);
  assert.equal((markup.match(/<textarea/g) ?? []).length, 1);
  assert.doesNotMatch(
    markup,
    /<input|<select|Insérer|Durée de cette étape|Température saisie/,
  );
  assert.deepEqual(step, before);
});

test("information cache refreshes after existing text edits and removed steps", () => {
  let recipes = [
    {
      ...structuredClone(recipeA),
      steps: [{ id: "cooking", text: "Cuire 20min à 180C" }],
    },
  ];
  const informationForRecipes = createRecipeInformationCache();
  informationForRecipes(recipes);
  recipes = structuredClone(recipes);
  recipes[0].steps[0].text = "Cuire 30min à 350F";
  assert.deepEqual(informationForRecipes(recipes).get(recipes[0].id), {
    minutes: 30,
    temperature: { value: 350, unit: "F" },
    ingredientCount: 1,
  });
  recipes = structuredClone(recipes);
  recipes[0].steps = [];
  assert.deepEqual(informationForRecipes(recipes).get(recipes[0].id), {
    minutes: null,
    temperature: null,
    ingredientCount: 1,
  });
});
