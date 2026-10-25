import test from "node:test";
import assert from "node:assert/strict";
import {
  emptyKitchen,
  newForm,
  quantityIncrements,
  temperatureIncrements,
  type Unit,
} from "../src/domain/model";
import {
  decimalText,
  quantityNumber,
  quantityText,
  roundingFor,
  temperatureText,
} from "../src/domain/display";
import {
  cookingStep,
  insertField,
  numericStep,
  stepText,
} from "../src/domain/instructions";
import {
  validateKitchen,
  fullBackup,
  recipeBackup,
  parseBackup,
  applyImport,
  importChoices,
} from "../src/domain/backup";
import { shopping } from "../src/domain/shopping";
import { shoppingText } from "../src/domain/shoppingText";
import { newSession, resolveSession } from "../src/domain/sessions";
import { fixture, stock } from "./fixtures";

const defaults = { quantityIncrement: 5, temperatureIncrement: 5 } as const;

test("kitchens default to independent nearest-five increments and Celsius", () => {
  const kitchen = emptyKitchen();
  assert.deepEqual(kitchen.preferences.rounding, defaults);
  assert.equal(kitchen.preferences.temperatureDisplay, "C");
  delete kitchen.preferences.rounding;
  assert.deepEqual(roundingFor(kitchen.preferences), defaults);
});

test("metric display rounds nearest increments and halfway ties upward", () => {
  for (const increment of quantityIncrements) {
    const rounding = { ...defaults, quantityIncrement: increment };
    assert.equal(
      quantityNumber(increment * 2, "g", rounding),
      String(increment * 2),
    );
    assert.equal(
      quantityNumber(increment * 2.5, "ml", rounding),
      String(increment * 3),
    );
  }
  assert.equal(quantityNumber(123, "g", defaults), "125");
  assert.equal(quantityNumber(7.5, "g", defaults), "10");
  assert.equal(quantityNumber(4.999999999999999, "g", defaults), "5");
  assert.equal(
    quantityNumber(0.3 + 0.6, "g", { ...defaults, quantityIncrement: 1 }),
    "1",
  );
});

test("kg and litres use equivalent gram and millilitre increments", () => {
  for (const unit of ["kg", "l"] as const) {
    assert.equal(quantityNumber(0.123, unit, defaults), "0,125");
    assert.equal(
      quantityNumber(0.123, unit, { ...defaults, quantityIncrement: 50 }),
      "0,1",
    );
    assert.equal(quantityNumber(0.000001, unit, defaults), "0,000001");
  }
});

test("counts, portions, factors and household measures share one-decimal formatting", () => {
  for (const [value, expected] of [
    [1.27, "1,3"],
    [1.25, "1,3"],
    [2, "2"],
    [0.03, "<0,1"],
    [0.05, "0,1"],
    [0, "0"],
    [-0, "0"],
    [0.30000000000000004, "0,3"],
  ] as const) {
    assert.equal(decimalText(value), expected);
    for (const unit of ["piece", "cup", "tbsp", "tsp", "package"] as Unit[])
      assert.equal(quantityNumber(value, unit, defaults), expected);
  }
  assert.equal(
    quantityText(
      { amount: 1.02, unit: "piece", conversionSnapshot: null },
      defaults,
    ),
    "1 unité",
  );
});

test("metric zero and tiny positive amounts stay distinct from missing quantities", () => {
  assert.equal(quantityNumber(0, "g", defaults), "0");
  assert.equal(quantityNumber(2, "g", defaults), "2");
  assert.equal(quantityNumber(0.003, "ml", defaults), "0,003");
  assert.notEqual(quantityNumber(1e-15, "g", defaults), "0");
  assert.equal(
    quantityText(
      { amount: null, unit: "g", conversionSnapshot: null },
      defaults,
    ),
    "Quantité non précisée",
  );
});

test("temperature conversion precedes rounding and handles negatives and ties", () => {
  for (const [value, expected] of [
    [181, "180 °C"],
    [183, "185 °C"],
    [180, "180 °C"],
    [-181, "-180 °C"],
    [-183, "-185 °C"],
    [-182.5, "-180 °C"],
    [0, "0 °C"],
    [-1, "0 °C"],
  ] as const)
    assert.equal(temperatureText(value, "C", "C", defaults), expected);
  assert.equal(temperatureText(181, "C", "F", defaults), "360 °F");
  assert.equal(temperatureText(450, "F", "C", defaults), "230 °C");
  assert.equal(
    temperatureText(100.00000000000001, "C", "C", defaults),
    "100 °C",
  );
  const expected = ["181 °C", "180 °C", "180 °C", "175 °C"];
  temperatureIncrements.forEach((increment, index) =>
    assert.equal(
      temperatureText(181, "C", "C", {
        ...defaults,
        temperatureIncrement: increment,
      }),
      expected[index],
    ),
  );
});

test("new temperature fields use the kitchen unit while previews retain source precision", () => {
  const entered = cookingStep("F");
  assert.ok(entered.kind === "structured");
  const duration = entered.parts.find((p) => p.type === "duration")!;
  const temperature = entered.parts.find((p) => p.type === "temperature")!;
  assert.equal(temperature.unit, "F");
  duration.value = "3.123";
  temperature.value = "181";
  const step = numericStep(entered);
  const before = structuredClone(step);
  assert.equal(stepText(step), "Cuire pendant 3,123 min à 181 °F.");
  assert.equal(
    stepText(step, "F", defaults),
    "Cuire pendant 3,123 min à 180 °F.",
  );
  assert.deepEqual(step, before);
  const inserted = insertField(
    { id: "text", kind: "text", text: "Cuire." },
    "temperature",
    undefined,
    "F",
  );
  assert.ok(inserted.kind === "structured");
  assert.equal(inserted.parts.find((p) => p.type === "temperature")!.unit, "F");
  const free = {
    id: "free",
    kind: "text" as const,
    text: "Cuire à 181 °C pendant 3,123 min.",
  };
  assert.equal(stepText(free, "F", defaults), free.text);
});

test("legacy v3 data loads with nearest-five defaults and normalizes entered to Celsius", () => {
  const legacy = structuredClone(fixture()) as any;
  delete legacy.preferences.rounding;
  legacy.preferences.temperatureDisplay = "entered";
  const loaded = validateKitchen(legacy);
  assert.equal(loaded.preferences.temperatureDisplay, "C");
  assert.deepEqual(roundingFor(loaded.preferences), defaults);
  assert.deepEqual(loaded.recipes, legacy.recipes);
  assert.equal(legacy.preferences.temperatureDisplay, "entered");
  for (const unit of ["C", "F"]) {
    legacy.preferences.temperatureDisplay = unit;
    assert.equal(validateKitchen(legacy).preferences.temperatureDisplay, unit);
  }
});

test("supplied rounding preferences are complete, non-null and strictly validated", () => {
  for (const invalid of [
    null,
    {},
    { quantityIncrement: 5 },
    { quantityIncrement: null, temperatureIncrement: 5 },
    { quantityIncrement: 0, temperatureIncrement: 5 },
    { quantityIncrement: 5, temperatureIncrement: 50 },
    { quantityIncrement: "5", temperatureIncrement: 5 },
    { ...defaults, countDecimals: 1 },
  ]) {
    const kitchen = structuredClone(fixture()) as any;
    kitchen.preferences.rounding = invalid;
    assert.throws(() => validateKitchen(kitchen), /invalides/);
  }
  for (const quantityIncrement of quantityIncrements)
    for (const temperatureIncrement of temperatureIncrements) {
      const kitchen = fixture();
      kitchen.preferences.rounding = {
        quantityIncrement,
        temperatureIncrement,
      };
      assert.doesNotThrow(() => validateKitchen(kitchen));
    }
});

test("backups round-trip display preferences; merges retain local settings and replacement restores imports", () => {
  const current = fixture();
  current.preferences.rounding = {
    quantityIncrement: 10,
    temperatureIncrement: 1,
  };
  current.draft = { form: newForm(), updatedAt: new Date().toISOString() };
  const incoming = fixture();
  incoming.preferences.rounding = {
    quantityIncrement: 25,
    temperatureIncrement: 10,
  };
  incoming.preferences.temperatureDisplay = "F";
  const backup = parseBackup(JSON.stringify(fullBackup(incoming)));
  assert.deepEqual(backup.data.preferences, incoming.preferences);
  const merged = applyImport(
    current,
    backup,
    "merge",
    importChoices(current, backup.data),
    "keep",
  );
  assert.deepEqual(merged.preferences, current.preferences);
  assert.deepEqual(merged.draft, current.draft);
  assert.deepEqual(
    applyImport(current, backup, "replace", {}, "keep").preferences,
    incoming.preferences,
  );
  const recipe = parseBackup(
    JSON.stringify(recipeBackup(incoming, incoming.recipes[0])),
  );
  assert.deepEqual(
    applyImport(
      current,
      recipe,
      "merge",
      importChoices(current, recipe.data),
      "keep",
    ).preferences,
    current.preferences,
  );
  const legacy = structuredClone(backup) as any;
  delete legacy.data.preferences.rounding;
  legacy.data.preferences.temperatureDisplay = "entered";
  const restored = applyImport(
    current,
    parseBackup(JSON.stringify(legacy)),
    "replace",
    {},
    "keep",
  );
  assert.equal(restored.preferences.temperatureDisplay, "C");
  assert.deepEqual(roundingFor(restored.preferences), defaults);
});

test("rounded grocery exports do not change scaling, coverage, shortage or purchase calculations", () => {
  const kitchen = fixture();
  kitchen.recipes[0].ingredients[0].amount = 123;
  kitchen.recipes[0].portions = 1.27;
  kitchen.selection = [newSession(kitchen.recipes[0], true)];
  kitchen.pantry = [stock(79)];
  const source = structuredClone(kitchen);
  const exact = shopping(kitchen);
  const scale = resolveSession(kitchen.recipes[0], kitchen.selection[0]);
  const text = shoppingText(kitchen);
  assert.match(text, /1,3 portions/);
  assert.match(
    text,
    /45 g à prévoir \(besoin : 125 g, provisions comptées : 80 g\)/,
  );
  assert.match(text, /1 × Emballage; reste prévu : 155 g/);
  assert.doesNotMatch(text, /≈|Valeur arrondie|Valeur exacte/);
  assert.deepEqual(kitchen, source);
  kitchen.preferences.rounding = {
    quantityIncrement: 25,
    temperatureIncrement: 25,
  };
  kitchen.preferences.temperatureDisplay = "F";
  assert.deepEqual(shopping(kitchen), exact);
  assert.deepEqual(
    resolveSession(kitchen.recipes[0], kitchen.selection[0]),
    scale,
  );
  assert.equal(exact.rows[0].shortage, 44);
  assert.equal(exact.rows[0].purchaseCount, 1);
  assert.equal(exact.rows[0].remaining, 156);
  assert.match(
    shoppingText(kitchen),
    /50 g à prévoir \(besoin : 125 g, provisions comptées : 75 g\)/,
  );
  assert.deepEqual({ ...kitchen, preferences: source.preferences }, source);
});
