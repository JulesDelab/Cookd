import { z } from "zod";
import { emptyKitchen, type Kitchen } from "./model";
import { validateKitchen } from "./validation";
import { DATA_VERSION } from "../version";
import { kitchenSchema, recipeSchema, formSchema } from "./schema";

// Version 4 is accepted only at the migration boundary; current recipes contain text steps.
const identifier = z.string().min(1).max(100);
const oldText = z.string().max(20000);
const textPart = z
  .object({ id: identifier, type: z.literal("text"), text: oldText })
  .strict();
const numericPart = (draft: boolean) =>
  z.discriminatedUnion("type", [
    textPart,
    z
      .object({
        id: identifier,
        type: z.literal("duration"),
        value: draft
          ? z.string().max(250)
          : z.number().finite().positive().max(1e9).nullable(),
        unit: z.enum(["s", "min", "h"]),
      })
      .strict(),
    z
      .object({
        id: identifier,
        type: z.literal("temperature"),
        value: draft
          ? z.string().max(250)
          : z.number().finite().min(-1e9).max(1e9).nullable(),
        unit: z.enum(["C", "F"]),
      })
      .strict(),
  ]);
const oldStep = (draft: boolean) =>
  z.discriminatedUnion("kind", [
    z
      .object({ id: identifier, kind: z.literal("text"), text: oldText })
      .strict(),
    z
      .object({
        id: identifier,
        kind: z.literal("structured"),
        parts: z.array(numericPart(draft)).max(500),
      })
      .strict(),
  ]);
const oldRecipe = recipeSchema.extend({
  cardInstructionStepId: identifier.nullable(),
  steps: z.array(oldStep(false)).max(500),
});
const oldForm = formSchema.extend({
  cardInstructionStepId: identifier.nullable(),
  steps: z.array(oldStep(true)).max(500),
});
const oldKitchen = kitchenSchema.extend({
  schemaVersion: z.literal(4),
  recipes: z.array(oldRecipe).max(10000),
  draft: z
    .object({ form: oldForm, updatedAt: z.string().datetime() })
    .strict()
    .nullable(),
});
type OldStep = z.infer<ReturnType<typeof oldStep>>;

function textStep(step: OldStep) {
  return {
    id: step.id,
    text:
      step.kind === "text"
        ? step.text
        : step.parts
            .map((part) => {
              if (part.type === "text") return part.text;
              const value =
                part.value === null || part.value === ""
                  ? part.type === "duration"
                    ? "[durée à préciser]"
                    : "[température à préciser]"
                  : String(part.value);
              return `${value} ${part.type === "temperature" ? "°" : ""}${part.unit}`;
            })
            .join(""),
  };
}
function migrateRecipe<
  T extends { steps: OldStep[]; cardInstructionStepId: string | null },
>(recipe: T) {
  const { cardInstructionStepId: _removed, steps, ...rest } = recipe;
  return { ...rest, steps: steps.map(textStep) };
}

/** Pure conversion and current-format validation, shared by load and import boundaries. */
export function migrateV4Kitchen(value: unknown) {
  const parsed = oldKitchen.safeParse(value);
  if (!parsed.success)
    throw new Error(
      "Les données de la cuisine de version 4 sont invalides. La mise à jour n’a pas été enregistrée.",
    );
  const source = parsed.data;
  return validateKitchen({
    ...source,
    schemaVersion: DATA_VERSION,
    recipes: source.recipes.map((recipe) => {
      if (
        recipe.status === "ready" &&
        recipe.steps.some(
          (step) =>
            step.kind === "structured" &&
            (!step.parts.length ||
              step.parts.every(
                (part) => part.type === "text" && !part.text.trim(),
              ) ||
              step.parts.some(
                (part) => part.type !== "text" && part.value === null,
              )),
        )
      )
        throw new Error(
          "Une recette complète contient une étape de préparation invalide. La mise à jour n’a pas été enregistrée.",
        );
      return migrateRecipe(recipe);
    }),
    draft: source.draft
      ? { ...source.draft, form: migrateRecipe(source.draft.form) }
      : null,
  });
}

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

export interface KitchenInitialization {
  kitchen: Kitchen;
  replace: boolean;
  notice: string | null;
}

/** Only invalid legacy content is discarded. No storage operations occur in this policy. */
export function prepareKitchenLoad(raw: unknown): KitchenInitialization {
  const source = record(raw);
  if (source?.schemaVersion !== 4)
    return {
      kitchen: raw === undefined ? emptyKitchen() : validateKitchen(raw),
      replace: false,
      notice: null,
    };
  try {
    const kitchen = migrateV4Kitchen(raw);
    if (!Number.isSafeInteger(kitchen.revision + 1))
      throw new Error("Révision invalide.");
    return {
      kitchen: { ...kitchen, revision: kitchen.revision + 1 },
      replace: true,
      notice: null,
    };
  } catch {
    const revision =
      Number.isSafeInteger(source.revision) &&
      typeof source.revision === "number" &&
      source.revision >= 0 &&
      source.revision < Number.MAX_SAFE_INTEGER
        ? source.revision
        : 0;
    return {
      kitchen: {
        ...emptyKitchen(),
        revision: Math.max(revision, Date.now()) + 1,
      },
      replace: true,
      notice:
        "Votre ancienne cuisine n’a pas pu être mise à jour. Ses recettes, brouillons, ingrédients, garde-manger, repas planifiés et réglages ont été supprimés. Une cuisine vide a été créée.",
    };
  }
}

/** Invalid imports throw; the storage-load discard policy is never used for files. */
export function migrateBackup(value: unknown): unknown {
  const source = record(value);
  if (source?.version !== 4) return value;
  const envelope = z
    .object({
      format: z.enum(["cookd-kitchen", "cookd-recipe"]),
      version: z.literal(4),
      data: z.unknown(),
    })
    .strict()
    .safeParse(value);
  if (!envelope.success || record(envelope.data.data)?.schemaVersion !== 4)
    throw new Error(
      "Format ou version non compatible. Les données du fichier ne correspondent pas à sa version.",
    );
  return {
    ...envelope.data,
    version: DATA_VERSION,
    data: migrateV4Kitchen(envelope.data.data),
  };
}
