import { z } from "zod";
import { units, quantityIncrements, temperatureIncrements } from "./model";
const text = z.string().max(20000),
  short = z.string().max(250),
  identifier = z.string().min(1).max(100);
const positive = z.number().finite().positive().max(1e9);
const stockAmount = z.number().finite().nonnegative().max(1e9);
const baseUnit = z.enum(["g", "ml", "piece"]);
const unit = z.enum(units);
export const packageSchema = z
  .object({
    id: identifier,
    label: short.min(1),
    netContent: z
      .object({ amount: positive, unit: z.enum(["g", "ml"]) })
      .strict()
      .nullable(),
    usableContent: z
      .object({ amount: positive, unit: baseUnit })
      .strict()
      .nullable(),
    basis: z.enum(["usable", "drained", "net", "unspecified"]),
  })
  .strict();
const snapshot = z
  .object({
    sourceUnit: z.enum(["piece", "package", "cup", "tbsp", "tsp"]),
    factor: z.number().finite().positive().max(1e18),
    baseUnit,
    package: packageSchema.nullable(),
    pieceWeightG: positive.nullable(),
  })
  .strict()
  .superRefine((s, ctx) => {
    let valid = true;
    if (s.sourceUnit === "piece")
      valid =
        s.baseUnit === "g" && s.factor === s.pieceWeightG && s.package === null;
    else if (s.sourceUnit === "package") {
      const c = s.package?.usableContent;
      valid =
        !!c &&
        s.baseUnit === (s.pieceWeightG ? "g" : c.unit) &&
        s.factor === c.amount * (s.pieceWeightG || 1) &&
        (!s.pieceWeightG || c.unit === "piece");
    } else
      valid =
        s.baseUnit === "ml" && s.package === null && s.pieceWeightG === null;
    if (!valid)
      ctx.addIssue({
        code: "custom",
        message: "Définition de conversion incohérente.",
      });
  });
const quantityFields = {
  amount: positive.nullable(),
  unit,
  conversionSnapshot: snapshot.nullable(),
};
const compatibleSnapshot = (q: {
  unit: string;
  conversionSnapshot: { sourceUnit: string } | null;
}) => !q.conversionSnapshot || q.unit === q.conversionSnapshot.sourceUnit;
const quantity = z.object(quantityFields).strict().refine(compatibleSnapshot);
const pantryQuantity = z
  .object({ ...quantityFields, amount: stockAmount.nullable() })
  .strict()
  .refine(compatibleSnapshot);
const line = z
  .object({
    ...quantityFields,
    id: identifier,
    ingredientId: identifier.nullable(),
    kind: z.enum(["amount", "taste"]),
  })
  .strict()
  .refine(compatibleSnapshot);
const formLine = z
  .object({
    ...quantityFields,
    id: identifier,
    ingredientId: z.string().max(100),
    kind: z.enum(["amount", "taste"]),
    amount: short,
  })
  .strict()
  .refine(compatibleSnapshot);
const ingredient = z
  .object({
    id: identifier,
    name: short.min(1),
    aliases: z.array(short.min(1)).max(50),
    form: z.enum(["as named", "raw", "cooked", "dried"]),
    pieceWeightG: positive.nullable(),
    purchasePackage: packageSchema.nullable(),
  })
  .strict();
const part = z.discriminatedUnion("type", [
  z.object({ id: identifier, type: z.literal("text"), text }).strict(),
  z
    .object({
      id: identifier,
      type: z.literal("duration"),
      value: positive.nullable(),
      unit: z.enum(["s", "min", "h"]),
    })
    .strict(),
  z
    .object({
      id: identifier,
      type: z.literal("temperature"),
      value: z.number().finite().min(-1e9).max(1e9).nullable(),
      unit: z.enum(["C", "F"]),
    })
    .strict(),
]);
const formPart = z.discriminatedUnion("type", [
  z.object({ id: identifier, type: z.literal("text"), text }).strict(),
  z
    .object({
      id: identifier,
      type: z.literal("duration"),
      value: short,
      unit: z.enum(["s", "min", "h"]),
    })
    .strict(),
  z
    .object({
      id: identifier,
      type: z.literal("temperature"),
      value: short,
      unit: z.enum(["C", "F"]),
    })
    .strict(),
]);
const textStep = z
  .object({ id: identifier, kind: z.literal("text"), text })
  .strict();
const step = z.discriminatedUnion("kind", [
  textStep,
  z
    .object({
      id: identifier,
      kind: z.literal("structured"),
      parts: z.array(part).max(500),
    })
    .strict(),
]);
const formStep = z.discriminatedUnion("kind", [
  textStep,
  z
    .object({
      id: identifier,
      kind: z.literal("structured"),
      parts: z.array(formPart).max(500),
    })
    .strict(),
]);
const recipeFields = {
  id: identifier,
  title: short,
  description: text,
  notes: text,
  source: text,
  favourite: z.boolean(),
  cardInstructionStepId: identifier.nullable(),
};
const recipe = z
  .object({
    ...recipeFields,
    portions: positive.nullable(),
    tags: z.array(short).max(100),
    status: z.enum(["draft", "ready"]),
    ingredients: z.array(line).max(500),
    steps: z.array(step).max(500),
    updatedAt: z.string().datetime(),
  })
  .strict();
const form = z
  .object({
    ...recipeFields,
    portions: short,
    tags: text,
    ingredients: z.array(formLine).max(500),
    steps: z.array(formStep).max(500),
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
const scalingForm = z
  .object({
    method: z.enum(["portions", "ingredient"]),
    portions: short,
    ingredientId: z.string().max(100),
    amount: short,
    unit,
    conversionSnapshot: snapshot.nullable(),
  })
  .strict()
  .refine(compatibleSnapshot);
export const kitchenSchema = z
  .object({
    schemaVersion: z.literal(3),
    revision: z.number().int().nonnegative(),
    ingredients: z.array(ingredient).max(10000),
    recipes: z.array(recipe).max(10000),
    draft: z
      .object({ form, updatedAt: z.string().datetime() })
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
            includedInShopping: z.boolean(),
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
          .object({
            cup: positive.nullable(),
            tbsp: positive.nullable(),
            tsp: positive.nullable(),
          })
          .strict(),
        temperatureDisplay: z
          .enum(["entered", "C", "F"])
          .transform((value) => (value === "entered" ? "C" : value)),
        rounding: z
          .object({
            quantityIncrement: z.literal(quantityIncrements),
            temperatureIncrement: z.literal(temperatureIncrements),
          })
          .strict()
          .optional(),
      })
      .strict(),
  })
  .strict();
