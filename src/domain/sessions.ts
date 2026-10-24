import {
  type CookingSession,
  type Recipe,
  type Scaling,
  type ScalingForm,
  parseAmount,
  positive,
} from "./model";
import { convertQuantity, clean } from "./units";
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
export function newSession(
  recipe: Recipe,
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
        conversionSnapshot: null,
      }
    : {
        method: "ingredient",
        portions: "",
        ingredientId: scaling.ingredientId,
        amount:
          scaling.target.amount === null ? "" : String(scaling.target.amount),
        unit: scaling.target.unit,
        conversionSnapshot: structuredClone(scaling.target.conversionSnapshot),
      };
}
export function parseScaling(form: ScalingForm): Scaling | null {
  if (form.method === "portions") {
    const portions = parseAmount(form.portions);
    return portions ? { method: "portions", portions } : null;
  }
  const amount = parseAmount(form.amount);
  return amount && form.ingredientId
    ? {
        method: "ingredient",
        ingredientId: form.ingredientId,
        target: {
          amount,
          unit: form.unit,
          conversionSnapshot: structuredClone(form.conversionSnapshot),
        },
      }
    : null;
}
export function resolveSession(
  recipe: Recipe | undefined,
  session: CookingSession,
): SessionResult {
  if (session.inputDraft) {
    const scaling = parseScaling(session.inputDraft);
    if (!scaling) return { error: "incomplete-session" };
    const result = resolveSession(recipe, {
      ...session,
      scaling,
      inputDraft: null,
    });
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
    const original = convertQuantity(lines[0]),
      target = convertQuantity(scale.target);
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
  return { factor: clean(factor), portions: clean(portions) };
}
export function updateSessionInput(
  recipe: Recipe,
  current: CookingSession,
  form: ScalingForm,
): CookingSession {
  const scaling = parseScaling(form);
  if (scaling) {
    const candidate = { ...current, scaling, inputDraft: null };
    if (!("error" in resolveSession(recipe, candidate))) return candidate;
  }
  return { ...current, inputDraft: structuredClone(form) };
}
