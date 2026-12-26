import {
  type CookingSession,
  type Recipe,
  type Scaling,
  type ScalingForm,
  parseAmount,
  positive,
  type Ingredient,
} from "./model";
import { calculationQuantity, clean, type Measures } from "./units";
export type SessionIssue =
  | "incomplete-session"
  | "incomplete-recipe"
  | "missing-anchor"
  | "duplicate-anchor"
  | "qualitative-anchor"
  | "incompatible-target"
  | "missing-definition"
  | "too-large"
  | "missing-quantity";
export type SessionResult =
  { factor: number; portions: number } | { error: SessionIssue };
export type CookingRecipe = Pick<
  Recipe,
  "id" | "title" | "status" | "portions" | "ingredients"
>;
export function newSession(
  recipe: Pick<CookingRecipe, "id" | "portions">,
  includedInShopping = false,
): CookingSession {
  return {
    recipeId: recipe.id,
    includedInShopping,
    scaling: { method: "portions", portions: recipe.portions! },
    inputDraft: null,
  };
}
export function scalingToForm(scaling: Scaling): ScalingForm {
  return scaling.method === "portions"
    ? {
        method: "portions",
        portions: String(scaling.portions),
        ingredientId: "",
        amount: "",
        unit: "g",
      }
    : {
        method: "ingredient",
        portions: "",
        ingredientId: scaling.ingredientId,
        amount:
          scaling.target.amount === null ? "" : String(scaling.target.amount),
        unit: scaling.target.unit,
      };
}
export function parseScaling(form: ScalingForm): Scaling | null {
  if (form.method === "portions") {
    const portions = parseAmount(form.portions);
    return portions && portions <= 1e9
      ? { method: "portions", portions }
      : null;
  }
  const amount = parseAmount(form.amount);
  return amount && form.ingredientId
    ? {
        method: "ingredient",
        ingredientId: form.ingredientId,
        target: {
          amount,
          unit: form.unit,
        },
      }
    : null;
}
export function resolveSession(
  recipe: CookingRecipe | undefined,
  session: CookingSession,
  measures?: Measures,
  ingredients: Ingredient[] = [],
  previewDraft = true,
): SessionResult {
  if (session.inputDraft) {
    const scaling = previewDraft && parseScaling(session.inputDraft);
    if (!scaling) return { error: "incomplete-session" };
    const result = resolveSession(
      recipe,
      {
        ...session,
        scaling,
        inputDraft: null,
      },
      measures,
      ingredients,
    );
    return result;
  }
  if (!recipe || recipe.status !== "ready" || !positive(recipe.portions))
    return { error: "incomplete-recipe" };
  const scale = session.scaling;
  let factor: number;
  if (scale.method === "portions") {
    if (!positive(scale.portions)) return { error: "incomplete-session" };
    factor = scale.portions / recipe.portions;
  } else {
    const lines = recipe.ingredients.filter(
      (l) => l.ingredientId === scale.ingredientId,
    );
    if (!lines.length) return { error: "missing-anchor" };
    if (lines.length > 1) return { error: "duplicate-anchor" };
    if (lines[0].kind === "taste") return { error: "qualitative-anchor" };
    const ingredient = ingredients.find((i) => i.id === scale.ingredientId);
    const original = calculationQuantity(lines[0], measures, false, ingredient),
      target = calculationQuantity(scale.target, measures, false, ingredient);
    if ("error" in original) return { error: original.error };
    if ("error" in target) return { error: target.error };
    if (original.unit !== target.unit) return { error: "incompatible-target" };
    factor = target.amount / original.amount;
  }
  const portions = recipe.portions * factor;
  if (
    !positive(factor) ||
    !positive(portions) ||
    portions > 1e12 ||
    factor > 1e12
  )
    return { error: "too-large" };
  // Rounding 1/6 before multiplying by 480 produces a false excess over 80.
  return { factor, portions: clean(portions) };
}
export function updateSessionInput(
  recipe: CookingRecipe,
  current: CookingSession,
  form: ScalingForm,
  measures?: Measures,
  ingredients: Ingredient[] = [],
): CookingSession {
  const scaling = parseScaling(form);
  if (scaling) {
    const candidate = { ...current, scaling, inputDraft: null };
    if (!("error" in resolveSession(recipe, candidate, measures, ingredients)))
      return candidate;
  }
  return { ...current, inputDraft: structuredClone(form) };
}
