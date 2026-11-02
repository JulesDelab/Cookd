import { type Recipe, type Step, type TemperatureUnit } from "./model";

export interface PreparationInformation {
  minutes: number | null;
  temperature: { value: number; unit: TemperatureUnit } | null;
}

export interface RecipeInformationValues extends PreparationInformation {
  ingredientCount: number;
}

interface CachedRecipeInformation {
  steps: Recipe["steps"];
  ingredients: Recipe["ingredients"];
  information: RecipeInformationValues;
}

function samePreparation(a: Step[], b: Step[]): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((step, index) => step.text === b[index].text))
  );
}

/** In-memory cache for one app session, shared by card and detail views. Dropped recipes are not retained. */
export function createRecipeInformationCache() {
  let cached = new Map<string, CachedRecipeInformation>();
  return (recipes: Recipe[]): ReadonlyMap<string, RecipeInformationValues> => {
    const next = new Map<string, CachedRecipeInformation>();
    const values = new Map<string, RecipeInformationValues>();
    for (const recipe of recipes) {
      const previous = cached.get(recipe.id);
      // Kitchen commits clone all records, so compare relevant values as well as references.
      const sameSteps =
        !!previous && samePreparation(previous.steps, recipe.steps);
      const sameIngredients =
        !!previous &&
        (previous.ingredients === recipe.ingredients ||
          (previous.ingredients.length === recipe.ingredients.length &&
            previous.ingredients.every(
              (line, index) =>
                line.ingredientId === recipe.ingredients[index].ingredientId,
            )));
      const information =
        previous && sameSteps && sameIngredients
          ? previous.information
          : {
              ...(sameSteps
                ? previous!.information
                : preparationInformation(recipe.steps)),
              ingredientCount: sameIngredients
                ? previous!.information.ingredientCount
                : distinctIngredientCount(recipe),
            };
      next.set(recipe.id, {
        steps: recipe.steps,
        ingredients: recipe.ingredients,
        information,
      });
      values.set(recipe.id, information);
    }
    cached = next;
    return values;
  };
}

/** Count occurrences before deciding visibility, including repeated equal values. */
export function preparationInformation(steps: Step[]): PreparationInformation {
  const durations: number[] = [];
  const temperatures: { value: number; unit: TemperatureUnit }[] = [];
  for (const step of steps) {
    // Read source units and precision, independently of display preferences.
    const text = step.text;
    for (const match of text.matchAll(
      /(?<![\p{L}\p{M}\p{N}_.,+\-])([+\-]?\d+(?:[.,]\d+)?)\s*(?:minutes|min|m)(?![\p{L}\p{M}\p{N}_])/gu,
    ))
      durations.push(Number(match[1].replace(",", ".")));
    for (const match of text.matchAll(
      /(?<![\p{L}\p{M}\p{N}_.,+\-])([+\-]?\d+(?:[.,]\d+)?)\s*°?\s*([CF])(?![\p{L}\p{M}\p{N}_])/gu,
    ))
      temperatures.push({
        value: Number(match[1].replace(",", ".")),
        unit: match[2] as TemperatureUnit,
      });
  }
  const minutes = durations.length === 1 ? durations[0] : null;
  const temperature = temperatures.length === 1 ? temperatures[0] : null;
  return {
    minutes:
      minutes !== null && Number.isFinite(minutes) && minutes > 0
        ? minutes
        : null,
    temperature:
      temperature && Number.isFinite(temperature.value) ? temperature : null,
  };
}

export function distinctIngredientCount(
  recipe: Pick<Recipe, "ingredients">,
): number {
  return new Set(
    recipe.ingredients
      .map((line) => line.ingredientId)
      .filter((id): id is string => !!id?.trim()),
  ).size;
}
