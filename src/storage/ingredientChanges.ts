import type { Ingredient, Kitchen } from "../domain/model";
import { replaceIngredient } from "../domain/ingredientUpdates";
import type { KitchenChanges } from "./changes";

export function ingredientChanges(
  current: Readonly<Kitchen>,
  ingredient: Ingredient,
): KitchenChanges {
  if (!current.ingredients.some((value) => value.id === ingredient.id))
    return { ingredients: { put: [ingredient] } };
  // The existing domain helper replaces only ingredients/checkmarks; a shallow shell isolates it.
  const next = { ...current };
  replaceIngredient(next, ingredient);
  return {
    ingredients: { put: [ingredient] },
    ...(next.checked !== current.checked ? { checked: next.checked } : {}),
  };
}
