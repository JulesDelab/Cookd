import { z } from "zod";
import { normalizeName } from "../domain/ingredients";
import {
  formSchema,
  kitchenSchema,
  recipeTimeMinutesSchema,
} from "../domain/schema";
import {
  formToRecipe,
  MAX_PREPARATION_TEXT_LENGTH,
  units,
  type Ingredient as EditorIngredient,
  type Recipe as EditorRecipe,
} from "../domain/model";

export const recipeId = z.uuid().brand<"RecipeId">();
export const ingredientId = z.uuid().brand<"IngredientId">();
const lineId = z.uuid().brand<"LineId">();
const stepId = z.uuid().brand<"StepId">();
const unit = z.enum(units);
const amount = z.number().positive().max(1e12);
export const revision = z.number().int().nonnegative();
export const version = revision.positive();
const unique = (values: string[]) => new Set(values).size === values.length;

export const ingredientSchema = kitchenSchema.shape.ingredients.element.extend({
  id: ingredientId,
  name: z.string().trim().max(250).refine(normalizeName),
});
const storedIngredientSchema = ingredientSchema.extend({ version });
export type Ingredient = z.infer<typeof storedIngredientSchema>;
export const conversionWrite = z.strictObject({
  version,
  conversionRates: ingredientSchema.shape.conversionRates,
});

const recipeFields = {
  id: recipeId,
  title: z.string().trim().min(1).max(250),
  portions: z.number().positive().max(1e9),
  prepMinutes: recipeTimeMinutesSchema,
  cookMinutes: recipeTimeMinutesSchema,
  notes: formSchema.shape.notes,
  favourite: z.boolean(),
};
const measured = z.strictObject({
  id: lineId,
  ingredientId,
  kind: z.literal("amount"),
  amount,
  unit,
});
const toTaste = z.strictObject({
  id: lineId,
  ingredientId,
  kind: z.literal("taste"),
  amount: z.null(),
  unit: z.null(),
});
export const savedRecipeSchema = z.strictObject({
  ...recipeFields,
  ingredients: z
    .array(z.discriminatedUnion("kind", [measured, toTaste]))
    .min(1)
    .max(500)
    .refine(
      (lines) =>
        unique(lines.map((line) => line.id)) &&
        unique(lines.map((line) => line.ingredientId)),
    ),
  steps: z
    .array(
      z.strictObject({
        id: stepId,
        text: z
          .string()
          .max(MAX_PREPARATION_TEXT_LENGTH)
          .refine((text) => text.trim().length > 0),
      }),
    )
    .min(1)
    .max(500)
    .refine((steps) => unique(steps.map((step) => step.id))),
});
type Recipe = z.infer<typeof savedRecipeSchema>;
export type StoredRecipe = Recipe & { version: number; updatedAt: number };
export type RecipeSummary = Pick<
  StoredRecipe,
  | "id"
  | "title"
  | "portions"
  | "prepMinutes"
  | "cookMinutes"
  | "favourite"
  | "version"
  | "updatedAt"
> & {
  notesPreview: string;
  ingredientCount: number;
  ingredientPreview: Recipe["ingredients"][number]["ingredientId"][];
};
export const recipeQueryLimit = 250;

const form = formSchema.extend({
  id: recipeId,
  ingredients: z
    .array(
      formSchema.shape.ingredients.element.extend({
        id: lineId,
        ingredientId: z.union([ingredientId, z.literal("")]),
      }),
    )
    .max(500)
    .refine((lines) => unique(lines.map((line) => line.id))),
  steps: z
    .array(formSchema.shape.steps.element.extend({ id: stepId }))
    .max(500)
    .refine((steps) => unique(steps.map((step) => step.id))),
});
const base = z.strictObject({ recipeId, version });
export const recipeDraftSchema = z
  .strictObject({ form, base: base.nullable() })
  .refine((draft) => !draft.base || draft.base.recipeId === draft.form.id);
export type RecipeDraft = z.infer<typeof recipeDraftSchema>;
export type DraftSummary = { id: string; title: string };
export type DraftState = { revision: number; draft: RecipeDraft | null };
export type RecipeFavouriteResult = {
  recipe: StoredRecipe;
  draftState: DraftState | null;
};
export const draftWrite = z.strictObject({
  revision,
  draft: recipeDraftSchema,
});
export const preferencesSchema = kitchenSchema.shape.preferences;
export type Preferences = z.infer<typeof preferencesSchema>;
export type AccountProfile = {
  displayName: string;
  avatarVersion: string | null;
};
export type Account = AccountProfile & { id: string; email: string };

export function parseSavedForm(raw: RecipeDraft["form"]) {
  const {
    status: _status,
    updatedAt: _updatedAt,
    ...recipe
  } = formToRecipe(raw, "ready");
  return savedRecipeSchema.safeParse({
    ...recipe,
    ingredients: recipe.ingredients.map((line) =>
      line.kind === "taste" ? { ...line, unit: null } : line,
    ),
  });
}

export function editorRecipe(recipe: StoredRecipe): EditorRecipe {
  const { version: _version, ...fields } = recipe;
  return {
    ...fields,
    ingredients: recipe.ingredients.map((line) => ({
      ...line,
      unit: line.unit ?? "g",
    })),
    status: "ready",
    updatedAt: new Date(recipe.updatedAt).toISOString(),
  };
}

export function editorIngredient(ingredient: Ingredient): EditorIngredient {
  const { version: _version, ...fields } = ingredient;
  return fields;
}
