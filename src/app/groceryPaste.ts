import { foldName } from "../domain/ingredients";
import { id, parseAmount, type Ingredient } from "../domain/model";
import {
  parseRecipeIngredient,
  pastedIngredientLines,
  pastedIngredientText,
} from "../domain/pastedIngredients";
import {
  groceryLabelLimit,
  groceryPasteLimit,
  grocerySourceLimit,
  type PastedGroceryArticle,
} from "./grocery";

export function parseGroceryPaste(
  text: string,
  ingredients: Ingredient[],
): PastedGroceryArticle[] {
  const lines = pastedIngredientLines(text);
  if (
    lines.length > groceryPasteLimit ||
    lines.some((line) => line.length > grocerySourceLimit)
  )
    throw new Error(
      "Le texte collé est trop long. Collez la liste en plusieurs fois.",
    );

  const names = new Map<string, Ingredient[]>();
  for (const ingredient of ingredients) {
    const key = foldName(ingredient.name);
    const group = names.get(key) ?? [];
    group.push(ingredient);
    names.set(key, group);
  }

  return lines.map((source) => {
    const parsed = parseRecipeIngredient(source, true);
    const title = pastedIngredientText(source);
    const matches = names.get(foldName(parsed.name)) ?? [];
    const unreadable = !!parsed.problem || parsed.tasteOnly;
    const ingredient =
      !unreadable && matches.length === 1 ? matches[0] : undefined;
    const label = unreadable
      ? source
          .slice(0, groceryLabelLimit)
          .replace(/[\uD800-\uDBFF]$/u, "")
          .trimEnd()
      : (ingredient?.name ?? parsed.name);
    const amount = unreadable ? null : parseAmount(parsed.amount);
    return {
      id: id(),
      ingredientId: ingredient?.id ?? null,
      label,
      amount,
      unit:
        amount === null ? (ingredient?.defaultUnit ?? "piece") : parsed.unit,
      ...(unreadable || matches.length > 1 ? { source } : {}),
      ...(title &&
      title.length <= groceryLabelLimit &&
      !(amount !== null && matches.length)
        ? { recipeMatch: { title, source } }
        : {}),
    };
  });
}
