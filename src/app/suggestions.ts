import type { BaseUnit } from "../domain/model";

export type IngredientSuggestion = { name: string; defaultUnit: BaseUnit };

export const ingredientSuggestions: IngredientSuggestion[] = [
  { name: "Farine", defaultUnit: "g" },
  { name: "Sucre", defaultUnit: "g" },
  { name: "Sel", defaultUnit: "g" },
  { name: "Beurre", defaultUnit: "g" },
  { name: "Lait", defaultUnit: "ml" },
  { name: "Œufs", defaultUnit: "piece" },
];
