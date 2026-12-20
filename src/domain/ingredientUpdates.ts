import { type Ingredient, type Kitchen } from "./model";
import { shopping } from "./shopping";

export function replaceIngredient(kitchen: Kitchen, ingredient: Ingredient) {
  const previous = shopping(kitchen).rows.filter(
    (r) => r.ingredient.id === ingredient.id,
  );
  const checked =
    previous.length > 0 &&
    previous.every((r) => kitchen.checked.includes(r.key));
  kitchen.ingredients = kitchen.ingredients.map((i) =>
    i.id === ingredient.id ? ingredient : i,
  );
  if (checked) {
    const nextKeys = shopping(kitchen)
      .rows.filter((r) => r.ingredient.id === ingredient.id)
      .map((r) => r.key);
    if (nextKeys.some((key) => !kitchen.checked.includes(key)))
      kitchen.checked = [...new Set([...kitchen.checked, ...nextKeys])];
  }
}
