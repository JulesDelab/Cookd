import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  recipeIngredientReferences,
  splitIngredientMentions,
  type IngredientReference,
} from "../src/domain/ingredientMentions";
import { scalingToForm, newSession } from "../src/domain/sessions";
import { InstructionView } from "../src/ui/Instructions";
import { fixture } from "./fixtures";
import { defaultPreferences } from "../src/domain/model";

const reference = (
  name: string,
  quantity = "100 g",
  lineId = name,
): IngredientReference => ({ lineId, name, quantity });

test("recognition preserves exact text and matches accents, case, ligatures and common plurals", () => {
  const text =
    "Ajoutez les ŒUFS, la farine et les courgettes. Puis les pâtes et le sel.";
  const parts = splitIngredientMentions(text, [
    reference("Oeuf"),
    reference("Farine"),
    reference("Courgette"),
    reference("Pâte"),
    reference("Sel"),
  ]);
  assert.equal(parts.map((part) => part.text).join(""), text);
  assert.deepEqual(
    parts.filter((part) => part.ingredients.length).map((part) => part.text),
    ["ŒUFS", "farine", "courgettes", "pâtes", "sel"],
  );
  const decomposed = "Mélanger la cre\u0300me fraîche.";
  const accent = splitIngredientMentions(decomposed, [
    reference("Crème fraîche"),
  ]);
  assert.equal(
    accent.filter((part) => part.ingredients.length)[0].text,
    "cre\u0300me fraîche",
  );
  assert.equal(accent.map((part) => part.text).join(""), decomposed);
});

test("full names win over shorter overlaps and punctuation does not join sentences", () => {
  const ingredients = [
    reference("Sucre"),
    reference("Sucre vanillé"),
    reference("Crème fraîche"),
    reference("Huile d’olive"),
  ];
  const text =
    "Sucre vanillé, sucre, crème-fraîche et huile d'olive. Crème. Fraîche.";
  const mentions = splitIngredientMentions(text, ingredients).filter(
    (part) => part.ingredients.length,
  );
  assert.deepEqual(
    mentions.map((part) => part.ingredients[0].name),
    ["Sucre vanillé", "Sucre", "Crème fraîche", "Huile d’olive"],
  );
  assert.equal(mentions[0].text, "Sucre vanillé");
});

test("saved aliases use the recipe ingredient quantity and preserve the phrase", () => {
  const kitchen = fixture();
  kitchen.ingredients[0].name = "Pomme de terre";
  kitchen.ingredients[0].aliases = ["patate"];
  const refs = recipeIngredientReferences(kitchen.recipes[0], kitchen);
  const text = "Ajoutez les PÂTATES et mélangez.";
  const parts = splitIngredientMentions(text, refs);
  assert.equal(parts.map((part) => part.text).join(""), text);
  assert.deepEqual(
    parts.filter((part) => part.ingredients.length),
    [{ text: "PÂTATES", ingredients: [refs[0]] }],
  );
});

test("recognition uses whole words, never fuzzy matches, and keeps ambiguous equal names separate", () => {
  const ingredients = [
    reference("Sel"),
    reference("Lait"),
    reference("Farine", "125 g", "a"),
    reference("Farine", "250 g", "b"),
  ];
  const text = "Casser, saler, laitue, farinne, puis farine et sel.";
  const parts = splitIngredientMentions(text, ingredients);
  const mentions = parts.filter((part) => part.ingredients.length);
  assert.deepEqual(
    mentions.map((part) => part.text),
    ["farine", "sel"],
  );
  assert.deepEqual(
    mentions[0].ingredients.map((i) => i.quantity),
    ["125 g", "250 g"],
  );
  assert.equal(parts.map((part) => part.text).join(""), text);
  assert.deepEqual(splitIngredientMentions("", ingredients), [
    { text: "", ingredients: [] },
  ]);
  assert.deepEqual(splitIngredientMentions("Du pain.", []), [
    { text: "Du pain.", ingredients: [] },
  ]);
});

test("quantities follow portions and ingredient targets without changing recipes", () => {
  const kitchen = fixture(),
    recipe = kitchen.recipes[0];
  kitchen.ingredients[0].name = "Farine";
  kitchen.ingredients.push({
    ...kitchen.ingredients[0],
    id: "not-in-recipe",
    name: "Lait",
  });
  const before = structuredClone(kitchen);
  assert.equal(
    recipeIngredientReferences(recipe, kitchen)[0].quantity,
    "100 g",
  );
  const preview = {
    ...scalingToForm(newSession(recipe).scaling),
    portions: "4",
  };
  const scaled = recipeIngredientReferences(recipe, kitchen, preview);
  assert.equal(scaled[0].quantity, "200 g");
  assert.equal(scaled.length, 1);
  assert.equal(
    splitIngredientMentions("Lait et farine", scaled).filter(
      (part) => part.ingredients.length,
    ).length,
    1,
  );
  const target = {
    ...preview,
    method: "ingredient" as const,
    ingredientId: kitchen.ingredients[0].id,
    amount: "350",
    unit: "g" as const,
  };
  assert.equal(
    recipeIngredientReferences(recipe, kitchen, target)[0].quantity,
    "350 g",
  );
  kitchen.selection = [
    { ...newSession(recipe), scaling: { method: "portions", portions: 6 } },
  ];
  assert.equal(
    recipeIngredientReferences(recipe, kitchen)[0].quantity,
    "300 g",
  );
  assert.deepEqual({ ...kitchen, selection: before.selection }, before);
});

test("invalid sessions do not expose stale totals, and taste and unknown amounts remain distinct", () => {
  const kitchen = fixture(),
    recipe = kitchen.recipes[0];
  const preview = {
    ...scalingToForm(newSession(recipe).scaling),
    portions: "unfinished",
  };
  assert.equal(
    recipeIngredientReferences(recipe, kitchen, preview)[0].quantity,
    "Session à compléter",
  );
  recipe.ingredients[0].kind = "taste";
  recipe.ingredients[0].amount = null;
  assert.equal(
    recipeIngredientReferences(recipe, kitchen, preview)[0].quantity,
    "Au goût",
  );
  recipe.status = "draft";
  recipe.ingredients[0].kind = "amount";
  assert.equal(
    recipeIngredientReferences(recipe, kitchen)[0].quantity,
    "Quantité non précisée",
  );
  recipe.ingredients[0].amount = 0.03;
  recipe.ingredients[0].unit = "cup";
  assert.equal(
    recipeIngredientReferences(recipe, kitchen)[0].quantity,
    "<0,1 tasse",
  );
});

test("instruction views expose accessible ingredient triggers while keeping text literal", () => {
  const ingredients = [reference("Farine", "250 g")];
  const plain = renderToStaticMarkup(
    createElement(InstructionView, {
      preferences: defaultPreferences(),
      step: {
        id: "plain",
        text: "Farine <script>alert(1)</script>.",
      },
      ingredients,
    }),
  );
  assert.match(plain, /<button[^>]*class="ingredient-mention"/);
  assert.match(plain, /aria-expanded="false"/);
  assert.match(plain, /Quantité pour « Farine »/);
  assert.ok(plain.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  const preview = renderToStaticMarkup(
    createElement(InstructionView, {
      preferences: defaultPreferences(),
      step: { id: "preview", text: "Farine" },
    }),
  );
  assert.doesNotMatch(preview, /ingredient-mention/);
});
