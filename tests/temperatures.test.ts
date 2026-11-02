import "fake-indexeddb/auto";
import test, { mock } from "node:test";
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
import { preparationInformation } from "../src/domain/recipeInformation";
import { InstructionView, InstructionEditor } from "../src/ui/Instructions";
import { Library } from "../src/ui/Library";
import { createRecipeInformationCache } from "../src/domain/recipeInformation";
import { fullBackup, recipeBackup, parseBackup } from "../src/domain/backup";
import { recoverRecipes } from "../src/domain/recovery";
import { IndexedDBRepository } from "../src/storage/repository";
import { fixture } from "./fixtures";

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
  assert.equal(
    preparationInformation([{ id: "multiple", text: "200C puis 200C" }])
      .temperature,
    null,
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
    assert.equal(
      preparationInformation([{ id: "range", text: source }]).temperature,
      null,
    );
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

test("conversion uses the units across every preparation step, excluding notes and descriptions", () => {
  const kitchen = fixture();
  const recipe = kitchen.recipes[0];
  recipe.description = "Description : 400F";
  recipe.notes = "Notes : 400F";
  const render = () =>
    renderToStaticMarkup(
      createElement(Library, {
        kitchen,
        initialRecipe: recipe.id,
        informationForRecipes: createRecipeInformationCache(),
        onAdd() {},
        onEdit() {},
        onResume() {},
        update: async () => {},
      }),
    );
  recipe.steps = [
    { id: "first", text: "Préchauffer à 181,5C." },
    { id: "second", text: "Puis cuire à 400F." },
  ];
  assert.equal(canConvertPreparationTemperatures(recipe.steps), false);
  for (const unit of ["C", "F"] as const) {
    kitchen.preferences = preferences(unit);
    const markup = render();
    assert.match(markup, /Préchauffer à 181,5C\./);
    assert.match(markup, /Puis cuire à 400F\./);
  }
  recipe.steps[1] = { id: "second", text: "Puis cuire à 200C." };
  assert.equal(canConvertPreparationTemperatures(recipe.steps), true);
  const markup = render();
  assert.match(markup, /Préchauffer à 360 °F\./);
  assert.match(markup, /Puis cuire à 390 °F\./);
  assert.match(markup, /Description : 400F/);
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
    "  Farine : 250 g.\nCuire 20 min à 200°C. <script>alert(1)</script>  ";
  const step = { id: "step", text };
  const before = structuredClone(step);
  const markup = renderToStaticMarkup(
    createElement(InstructionView, {
      step,
      preferences: preferences("F"),
      ingredients: [{ lineId: "flour", name: "Farine", quantity: "250 g" }],
    }),
  );
  assert.match(markup, /class="ingredient-mention"/);
  assert.match(markup, /Quantité pour « Farine »/);
  assert.match(markup, /250 g\.\nCuire 20 min à 390 °F\./);
  assert.ok(markup.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.match(markup, /  <button/);
  assert.match(markup, /&lt;\/script&gt;  <\/p>/);
  assert.deepEqual(step, before);
});

test("preference changes re-render preparation only, with no recipe writes or conversion drift", async () => {
  const source = fixture();
  const recipe = source.recipes[0];
  recipe.steps = [{ id: "oven", text: "Cheddar : cuire à 200C." }];
  recipe.description = "Description originale : 200C";
  recipe.notes = "Notes originales : 200C";
  const repo = new IndexedDBRepository(crypto.randomUUID());
  const saved = await repo.replaceKitchen(source, 0);
  const original = structuredClone(saved);
  const full = JSON.stringify(fullBackup(saved)),
    single = JSON.stringify(recipeBackup(saved, saved.recipes[0]));
  const writes: string[] = [],
    put = IDBObjectStore.prototype.put;
  const guard = mock.method(
    IDBObjectStore.prototype,
    "put",
    function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      writes.push(this.name);
      return put.call(this, value, key);
    },
  );
  const render = (kitchen: typeof saved) =>
    renderToStaticMarkup(
      createElement(Library, {
        kitchen,
        initialRecipe: recipe.id,
        informationForRecipes: createRecipeInformationCache(),
        onAdd() {},
        onEdit() {},
        onResume() {},
        update: async () => {},
      }),
    );
  try {
    const fahrenheit = await repo.commitChanges(
      { preferences: preferences("F") },
      saved.revision,
    );
    const markup = render(fahrenheit);
    assert.match(markup, /cuire à 390 °F\./);
    assert.match(markup, /Description originale : 200C/);
    assert.match(markup, /Notes originales : 200C/);
    assert.match(markup, /ingredient-mention/);
    const celsius = await repo.commitChanges(
      { preferences: preferences("C", 1) },
      fahrenheit.revision,
    );
    assert.match(render(celsius), /cuire à 200 °C\./);
    assert.equal(celsius.recipes, saved.recipes);
    assert.deepEqual(celsius.recipes, original.recipes);
    assert.deepEqual(writes, [
      "preferences",
      "metadata",
      "preferences",
      "metadata",
    ]);
    assert.equal(
      JSON.stringify(recipeBackup(celsius, celsius.recipes[0])).includes(
        '"text":"Cheddar : cuire à 200C."',
      ),
      true,
    );
    assert.equal(
      parseBackup(full).data.recipes[0].steps[0].text,
      recipe.steps[0].text,
    );
    assert.equal(
      parseBackup(single).data.recipes[0].steps[0].text,
      recipe.steps[0].text,
    );
    assert.ok(
      recoverRecipes(celsius).recipes[0].text.includes(recipe.steps[0].text),
    );
    const editor = renderToStaticMarkup(
      createElement(InstructionEditor, {
        step: recipe.steps[0],
        index: 0,
        onChange() {},
      }),
    );
    assert.match(editor, /Cheddar : cuire à 200C\./);
  } finally {
    guard.mock.restore();
    repo.close();
  }
});
