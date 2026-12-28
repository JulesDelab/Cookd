import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  recognizeTemperatures,
  displayTemperatures,
  canConvertPreparationTemperatures,
} from "../src/domain/temperatures";
import { defaultPreferences } from "../src/domain/model";
import { temperatureText } from "../src/domain/display";
import { InstructionView, InstructionEditor } from "../src/ui/Instructions";
import { RecipeInformation } from "../src/ui/RecipeInformation";
import { RecipeDetails } from "../src/app/RecipeBook";
import { savedRecipeSchema } from "../src/app/schema";
import { fullBackup } from "../src/domain/backup";
import { fixture } from "./fixtures";

function renderDetails(kitchen: ReturnType<typeof fixture>) {
  const { status: _status, updatedAt, ...fields } = kitchen.recipes[0];
  const ingredient = { ...kitchen.ingredients[0], id: crypto.randomUUID() };
  const recipe = savedRecipeSchema.parse({
    ...fields,
    id: crypto.randomUUID(),
    ingredients: fields.ingredients.map((line) => ({
      ...line,
      id: crypto.randomUUID(),
      ingredientId: ingredient.id,
    })),
    steps: fields.steps.map((step) => ({ ...step, id: crypto.randomUUID() })),
  });
  return renderToStaticMarkup(
    createElement(RecipeDetails, {
      recipe: { ...recipe, version: 1, updatedAt: Date.parse(updatedAt) },
      kitchen: { ...kitchen, ingredients: [ingredient] },
      busy: false,
      back() {},
      edit() {},
      toggleFavourite() {},
      startTimer() {},
      activeTimerSources: new Set<string>(),
      reload() {},
      async remove() {},
      async request() {
        throw new Error(
          "Static recipe rendering should not request session data",
        );
      },
      async update() {},
      async saveSession() {
        return undefined;
      },
    }),
  );
}

const preferences = (unit: "C" | "F", increment: 1 | 5 | 10 | 25 = 5) => ({
  ...defaultPreferences(),
  temperatureDisplay: unit,
  rounding: { quantityIncrement: 5 as const, temperatureIncrement: increment },
});

test("recognition returns exact source spans and source values independently of rendering", () => {
  const source =
    "🥣 Farine : cuire 20 min à 181,5°C. Puis 400 F et 180–200 °C.\n";
  const mentions = recognizeTemperatures(source);
  assert.deepEqual(
    mentions.map((mention) => source.slice(mention.start, mention.end)),
    ["181,5°C", "400 F", "180–200 °C"],
  );
  assert.deepEqual(
    mentions.flatMap((mention) => mention.values),
    [
      { value: 181.5, unit: "C" },
      { value: 400, unit: "F" },
      { value: 180, unit: "C" },
      { value: 200, unit: "C" },
    ],
  );
  displayTemperatures(source, preferences("F"));
  displayTemperatures(source, preferences("C"));
  assert.deepEqual(recognizeTemperatures(source), mentions);
});

test("recognizes the existing compact, spaced, signed and decimal C/F formats", () => {
  for (const [source, value, unit] of [
    ["180C", 180, "C"],
    ["180 C", 180, "C"],
    ["180" + " ".repeat(5000) + "C", 180, "C"],
    ["180°C", 180, "C"],
    ["180 ° C", 180, "C"],
    ["350F", 350, "F"],
    ["350 °F", 350, "F"],
    ["350\u00a0°F", 350, "F"],
    ["181,5°C", 181.5, "C"],
    ["181.5°C", 181.5, "C"],
    ["+20 °C", 20, "C"],
    ["-18 C", -18, "C"],
    ["0 °F", 0, "F"],
  ] as const) {
    assert.deepEqual(
      recognizeTemperatures(source).flatMap((mention) => mention.values),
      [{ value, unit }],
      source,
    );
    assert.equal(
      displayTemperatures(source, preferences("F")),
      temperatureText(value, unit, "F", preferences("F").rounding),
      source,
    );
  }
});

test("conversion uses existing preferences and rounds after conversion, including same-unit rendering", () => {
  assert.equal(
    displayTemperatures("Cuire à 200 °C.", preferences("F")),
    "Cuire à 390 °F.",
  );
  assert.equal(
    displayTemperatures("Cuire à 400 °F.", preferences("C")),
    "Cuire à 205 °C.",
  );
  assert.equal(
    displayTemperatures("0°C, -18°C, -40°C", preferences("C", 1)),
    "0 °C, -18 °C, -40 °C",
  );
  for (const [increment, expected] of [
    [1, 181],
    [5, 180],
    [10, 180],
    [25, 175],
  ] as const)
    assert.equal(
      displayTemperatures("181C", preferences("C", increment)),
      `${expected} °C`,
    );
  for (const [increment, expected] of [
    [1, 358],
    [5, 360],
    [10, 360],
    [25, 350],
  ] as const)
    assert.equal(
      displayTemperatures("181C", preferences("F", increment)),
      `${expected} °F`,
    );
});

test("all repeated same-unit temperatures convert, while mixed units stay exactly literal", () => {
  for (const unit of ["C", "F"] as const)
    for (const source of [
      "350 °F (180 °C), puis 350F.",
      "0°C, -18°C, -40°F",
      "181,5C puis 400F",
      "180 °C–400 °F",
    ])
      assert.equal(displayTemperatures(source, preferences(unit)), source);
  assert.equal(
    displayTemperatures("200C puis 200C", preferences("F")),
    "390 °F puis 390 °F",
  );
  assert.equal(
    displayTemperatures("350F puis 400F", preferences("C")),
    "175 °C puis 205 °C",
  );
});

test("shared-unit and explicit-unit ranges convert both endpoints and preserve their separator", () => {
  for (const separator of [
    "–",
    "-",
    "—",
    " – ",
    "\u00a0–\u00a0",
    " à ",
    " et ",
    " to ",
    " and ",
  ]) {
    const source = `Cuire à 180${separator}200 °C.`;
    assert.equal(
      displayTemperatures(source, preferences("F")),
      `Cuire à 355${separator}390 °F.`,
    );
    assert.equal(recognizeTemperatures(source)[0].values.length, 2);
  }
  assert.equal(
    displayTemperatures("180 °C–200 °C", preferences("F")),
    "355 °F–390 °F",
  );
  assert.equal(
    displayTemperatures("-20–-10C", preferences("F", 1)),
    "-4–14 °F",
  );
  assert.equal(displayTemperatures("350-400F", preferences("C")), "175-205 °C");
  assert.equal(
    displayTemperatures("180C et 20 min", preferences("F")),
    "355 °F et 20 min",
  );
});

test("mixed units around an ingredient hint disable conversion on both sides", () => {
  const markup = renderToStaticMarkup(
    createElement(InstructionView, {
      step: { id: "mixed", text: "181,5C : ajouter Farine puis cuire à 400F." },
      preferences: preferences("F"),
      ingredients: [{ lineId: "flour", name: "Farine", quantity: "250 g" }],
    }),
  );
  assert.match(markup, /181,5C : ajouter/);
  assert.match(markup, /cuire à 400F\./);
  assert.match(markup, /class="ingredient-mention"/);
});

test("conversion uses the units across every preparation step and leaves notes literal", () => {
  const kitchen = fixture();
  const recipe = kitchen.recipes[0];
  recipe.notes = "Notes : 400F";
  recipe.steps = [
    { id: "first", text: "Préchauffer à 181,5C." },
    { id: "second", text: "Puis cuire à 400F." },
  ];
  assert.equal(canConvertPreparationTemperatures(recipe.steps), false);
  for (const unit of ["C", "F"] as const) {
    kitchen.preferences = preferences(unit);
    const markup = renderDetails(kitchen);
    assert.match(markup, /Préchauffer à 181,5C\./);
    assert.match(markup, /Puis cuire à 400F\./);
  }
  recipe.steps[1] = { id: "second", text: "Puis cuire à 200C." };
  assert.equal(canConvertPreparationTemperatures(recipe.steps), true);
  const markup = renderDetails(kitchen);
  assert.match(markup, /Préchauffer à 360 °F\./);
  assert.match(markup, /Puis cuire à 390 °F\./);
  assert.match(markup, /Notes : 400F/);
  assert.equal(canConvertPreparationTemperatures([]), false);
});

test("unrelated values, malformed tokens and unsupported units remain literal without partial conversion", () => {
  for (const source of [
    "200 g, 20 ml, 20 min, 3 œufs, 180, 350",
    "180 Carottes; 350 Farine; 180 Celsius; 350 Fahrenheit; 180 K",
    "x180C; four180C; étape180C; 180C2; 180C_; 180Cé; 180C\u0301",
    "12.20.5C; 1e3C; --18C; −18C; 180c; 350f; 200°Fahrenheit",
    "abc180 – 200 °C",
    "12.18.180–200C",
    "180–190–200 °C",
    "180 C–200 Celsius",
    "180C–200K",
    "180C–200",
    "180–200",
    "180" + " ".repeat(5000) + "Carottes",
    `${"9".repeat(400)} °C`,
  ]) {
    assert.equal(displayTemperatures(source, preferences("F")), source, source);
    assert.deepEqual(recognizeTemperatures(source), [], source);
  }
});

test("surrounding wording, newlines, quantities and markup stay intact alongside ingredient hints", () => {
  const text =
    "  Farine : 250 g.\nCuire 15 a 20 minutes à 200°C. <script>alert(1)</script>  ";
  const step = { id: "step", text };
  const before = structuredClone(step);
  const markup = renderToStaticMarkup(
    createElement(InstructionView, {
      step,
      preferences: preferences("F"),
      ingredients: [{ lineId: "flour", name: "Farine", quantity: "250 g" }],
      timerControls: {
        recipeId: "recipe",
        activeSources: new Set<string>(),
        start() {},
      },
    }),
  );
  assert.match(markup, /class="ingredient-mention"/);
  assert.match(markup, /Quantité pour « Farine »/);
  assert.match(
    markup,
    /250 g\.\nCuire <button[^>]+>15 a 20 minutes<\/button> à 390 °F\./,
  );
  assert.ok(markup.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.match(markup, /  <button/);
  assert.match(markup, /&lt;\/script&gt;  <\/p>/);
  assert.deepEqual(step, before);
});

test("preference changes re-render preparation and preserve the saved recipe and rescue text", () => {
  const kitchen = fixture();
  const recipe = kitchen.recipes[0];
  recipe.steps = [{ id: "oven", text: "Cheddar : cuire à 200C." }];
  recipe.notes = "Description originale : 200C\n\nNotes originales : 200C";
  const original = structuredClone(recipe);
  kitchen.preferences = preferences("F");
  const markup = renderDetails(kitchen);
  assert.match(markup, /cuire à 390 °F./);
  assert.match(markup, /Description originale : 200C/);
  assert.match(markup, /Notes originales : 200C/);
  assert.match(markup, /ingredient-mention/);
  kitchen.preferences = preferences("C", 1);
  assert.match(renderDetails(kitchen), /cuire à 200 °C./);
  assert.deepEqual(recipe, original);
  assert.deepEqual(fullBackup(kitchen).data.recipes[0], original);
  const editor = renderToStaticMarkup(
    createElement(InstructionEditor, {
      step: recipe.steps[0],
      index: 0,
      onChange() {},
    }),
  );
  assert.match(editor, /Cheddar : cuire à 200C./);
});

test("recipe details show the four facts together above the ingredient and preparation sections", () => {
  const kitchen = fixture();
  kitchen.recipes[0].steps = [{ id: "oven", text: "Cuire 20 min à 200C." }];
  kitchen.recipes[0].prepMinutes = 0;
  kitchen.recipes[0].cookMinutes = 30;
  const markup = renderDetails(kitchen);
  const start = markup.indexOf('class="recipe-information"');
  const end = markup.indexOf('class="cookbook-columns"');
  assert.ok(start >= 0 && start < end);
  const facts = markup.slice(start, end);
  assert.match(facts, /Préparation<\/span><span[^>]*>0\u00a0min/);
  assert.match(facts, /Cuisson<\/span><span[^>]*>30\u00a0min/);
  assert.match(facts, /Portions?<\/span><span[^>]*>\d+/);
  assert.match(facts, /Ingrédients?<\/span><span[^>]*>\d+/);
  assert.doesNotMatch(
    markup.slice(end),
    /class="recipe-information"|0\u00a0min|30\u00a0min/,
  );
  assert.doesNotMatch(markup, /Durées et températures/);
  assert.match(markup, /<button[^>]+>20 min<\/button> à 200 °C/);
});

test("cookbook facts leave the bottom left, top left and bottom right empty in order", () => {
  const factSlots = (
    prepMinutes?: number,
    cookMinutes?: number,
    ingredientCount?: number,
  ) =>
    [
      ...renderToStaticMarkup(
        createElement(RecipeInformation, {
          cookbook: true,
          portions: 4,
          prepMinutes,
          cookMinutes,
          ingredientCount,
        }),
      ).matchAll(
        /data-fact-slot="([^"]+)"[^>]*>.*?recipe-information-label">([^<]+)/g,
      ),
    ].map(([, slot, label]) => [slot, label]);

  const counts = [
    ["top-right", "Portions"],
    ["bottom-right", "Ingrédients"],
  ];
  assert.deepEqual(factSlots(15, 30, 7), [
    ...counts,
    ["top-left", "Préparation"],
    ["bottom-left", "Cuisson"],
  ]);
  assert.deepEqual(factSlots(15, undefined, 7), [
    ...counts,
    ["top-left", "Préparation"],
  ]);
  assert.deepEqual(factSlots(undefined, 30, 7), [
    ...counts,
    ["top-left", "Cuisson"],
  ]);
  assert.deepEqual(factSlots(undefined, undefined, 7), counts);
  assert.deepEqual(factSlots(), [counts[0]]);
});
