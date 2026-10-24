// Test-only records. This module is never imported by the application.
import {
  emptyKitchen,
  type Ingredient,
  type Recipe,
  type CookingSession,
  type PantryItem,
  type Unit,
} from "../src/domain/model";
export const cheddar: Ingredient = {
  id: "cheddar-id",
  name: "Cheddar",
  aliases: ["cheddar cheese"],
  form: "as named",
  pieceWeightG: null,
  purchasePackage: {
    id: "cheddar-pack",
    label: "Emballage",
    usableContent: { amount: 200, unit: "g" },
    netContent: null,
    basis: "usable",
  },
};
export const recipeA: Recipe = {
  id: "recipe-a",
  title: "Test A",
  portions: 2,
  description: "",
  notes: "",
  tags: [],
  source: "",
  favourite: false,
  status: "ready",
  ingredients: [
    {
      id: "line-a",
      ingredientId: cheddar.id,
      kind: "amount",
      amount: 100,
      unit: "g",
      conversionSnapshot: null,
    },
  ],
  steps: [{ id: "step-a", kind: "text", text: "Test-only preparation." }],
  cardInstructionStepId: null,
  updatedAt: "2026-10-17T12:00:00.000Z",
};
export const recipeB: Recipe = {
  ...structuredClone(recipeA),
  id: "recipe-b",
  title: "Test B",
  ingredients: [
    {
      id: "line-b",
      ingredientId: cheddar.id,
      kind: "amount",
      amount: 0.15,
      unit: "kg",
      conversionSnapshot: null,
    },
  ],
};
export function fixture() {
  return {
    ...emptyKitchen(),
    ingredients: [structuredClone(cheddar)],
    recipes: [structuredClone(recipeA), structuredClone(recipeB)],
  };
}
export function selected(recipeId = "recipe-a", portions = 2): CookingSession {
  return {
    recipeId,
    includedInShopping: true,
    scaling: { method: "portions", portions },
    inputDraft: null,
  };
}
export function stock(
  amount: number | null,
  unit: Unit = "g",
  ingredientId = cheddar.id,
): PantryItem & { mode: "measured" } {
  return {
    ingredientId,
    mode: "measured",
    quantities: [{ amount, unit, conversionSnapshot: null }],
  };
}
