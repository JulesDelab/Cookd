import { z } from "zod";
import { ingredientNameKey } from "./ingredients";
import { DATA_VERSION } from "../version";
import {
  units,
  quantityIncrements,
  temperatureIncrements,
  MAX_PREPARATION_TEXT_LENGTH,
  MAX_RECIPE_TIME_MINUTES,
  MAX_RECIPE_NOTES_LENGTH,
} from "./model";
const short = z.string().max(250),
  identifier = z.string().min(1).max(100);
const positive = z.number().finite().positive().max(1e9);
export const recipeTimeMinutesSchema = z
  .number()
  .int()
  .nonnegative()
  .max(MAX_RECIPE_TIME_MINUTES)
  .nullable();
const baseUnit = z.enum(["g", "ml", "piece"]);
const unit = z.enum(units);
const quantityFields = {
  amount: z.number().finite().positive().max(1e12).nullable(),
  unit,
};
const quantity = z.object(quantityFields).strict();
export const pantryQuantity = z
  .object({
    ...quantityFields,
    amount: z.number().finite().nonnegative().max(1e12).nullable(),
  })
  .strict();
const line = z
  .object({
    ...quantityFields,
    id: identifier,
    ingredientId: identifier.nullable(),
    kind: z.enum(["amount", "taste"]),
  })
  .strict();
const formLine = z
  .object({
    ...quantityFields,
    id: identifier,
    ingredientId: z.string().max(100),
    kind: z.enum(["amount", "taste"]),
    amount: short,
  })
  .strict();
const ingredient = z
  .object({
    id: identifier,
    name: short.min(1),
    aliases: z
      .array(short.trim().refine(ingredientNameKey))
      .max(100)
      .optional(),
    defaultUnit: baseUnit,
    packageAmount: z.number().finite().positive().max(1e12).nullable(),
    conversionRates: z
      .array(
        z
          .object({
            from: unit,
            to: unit,
            factor: z.number().finite().positive().max(1e18),
          })
          .strict()
          .refine((r) => r.from !== r.to),
      )
      .max(100)
      .refine(
        (rates) =>
          new Set(rates.map((r) => [r.from, r.to].sort().join(":"))).size ===
          rates.length,
        "Définitions de conversion en double.",
      ),
  })
  .strict();
const step = z
  .object({ id: identifier, text: z.string().max(MAX_PREPARATION_TEXT_LENGTH) })
  .strict();
const recipeFields = {
  id: identifier,
  title: short,
  notes: z.string().max(MAX_RECIPE_NOTES_LENGTH),
  favourite: z.boolean(),
};
const recipeSchema = z
  .object({
    ...recipeFields,
    portions: positive.nullable(),
    prepMinutes: recipeTimeMinutesSchema,
    cookMinutes: recipeTimeMinutesSchema,
    status: z.enum(["draft", "ready"]),
    ingredients: z.array(line).max(500),
    steps: z.array(step).max(500),
    updatedAt: z.string().datetime(),
  })
  .strict();
export const formSchema = z
  .object({
    ...recipeFields,
    portions: short,
    prepMinutes: short,
    cookMinutes: short,
    ingredients: z.array(formLine).max(500),
    steps: z.array(step).max(500),
  })
  .strict();
const scaling = z.discriminatedUnion("method", [
  z.object({ method: z.literal("portions"), portions: positive }).strict(),
  z
    .object({
      method: z.literal("ingredient"),
      ingredientId: identifier,
      target: quantity,
    })
    .strict(),
]);
export const scalingForm = z
  .object({
    method: z.enum(["portions", "ingredient"]),
    portions: short,
    ingredientId: z.string().max(100),
    amount: short,
    unit,
  })
  .strict();
export const kitchenSchema = z
  .object({
    schemaVersion: z.literal(DATA_VERSION),
    revision: z.number().int().nonnegative(),
    ingredients: z.array(ingredient).max(10000),
    recipes: z.array(recipeSchema).max(10000),
    draft: z
      .object({ form: formSchema, updatedAt: z.string().datetime() })
      .strict()
      .nullable(),
    pantry: z
      .array(
        z.discriminatedUnion("mode", [
          z
            .object({
              ingredientId: identifier,
              mode: z.literal("measured"),
              quantities: z.array(pantryQuantity).min(1).max(500),
              inStock: z.boolean().optional(),
            })
            .strict(),
          z
            .object({
              ingredientId: identifier,
              mode: z.literal("availability"),
              availability: z.enum([
                "available",
                "low",
                "unavailable",
                "unknown",
              ]),
            })
            .strict(),
        ]),
      )
      .max(10000),
    selection: z
      .array(
        z
          .object({
            recipeId: identifier,
            scaling,
            inputDraft: scalingForm.nullable(),
          })
          .strict(),
      )
      .max(10000),
    checked: z.array(short).max(50000),
    preferences: z
      .object({
        subtractPantry: z.boolean(),
        measures: z
          .object({ cup: positive, tbsp: positive, tsp: positive })
          .strict(),
        temperatureDisplay: z.enum(["C", "F"]),
        rounding: z
          .object({
            quantityIncrement: z.literal(quantityIncrements),
            temperatureIncrement: z.literal(temperatureIncrements),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();
