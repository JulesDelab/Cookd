import { z } from "zod";
import { DATA_VERSION } from "../version";
import {
  emptyKitchen,
  id,
  copyRecipe,
  recipeErrors,
  type Kitchen,
  type Ingredient,
  type Recipe,
  type Step,
} from "./model";
import { sameIdentity, normalizeName, matches } from "./ingredients";
import { kitchenSchema } from "./schema";
export function unique(values: string[], what: string) {
  if (new Set(values).size !== values.length)
    throw new Error(`Doublons dans ce fichier : ${what}.`);
}
function validateSteps(steps: Step<unknown>[], selected: string | null) {
  unique(
    steps.map((s) => s.id),
    "identifiants d’étapes",
  );
  unique(
    steps.flatMap((s) =>
      s.kind === "structured" ? s.parts.map((p) => p.id) : [],
    ),
    "identifiants de champs de préparation",
  );
  if (selected && !steps.some((s) => s.id === selected))
    throw new Error("L’instruction choisie pour la carte est introuvable.");
}
export function validateKitchen(value: unknown): Kitchen {
  const result = kitchenSchema.safeParse(value);
  if (!result.success)
    throw new Error(
      "Les données de la cuisine sont invalides : une valeur est manquante, hors limites ou dans un format non accepté.",
    );
  const k = result.data;
  unique(
    k.ingredients.map((i) => i.id),
    "identifiants d’ingrédients",
  );
  unique(
    k.recipes.map((r) => r.id),
    "identifiants de recettes",
  );
  unique(
    k.selection.map((s) => s.recipeId),
    "recettes choisies",
  );
  unique(
    k.pantry.map((p) => p.ingredientId),
    "lignes du garde-manger",
  );
  unique(k.checked, "articles cochés");
  const ingredientIds = new Set(k.ingredients.map((i) => i.id));
  for (const i of k.ingredients) {
    if (!normalizeName(i.name))
      throw new Error("Les noms d’ingrédients ne peuvent pas être vides.");
  }
  for (const r of k.recipes) {
    unique(
      r.ingredients.map((l) => l.id),
      "identifiants de lignes de recette",
    );
    validateSteps(r.steps, r.cardInstructionStepId);
    for (const l of r.ingredients) {
      if (l.ingredientId && !ingredientIds.has(l.ingredientId))
        throw new Error(
          `Un ingrédient de « ${r.title || "un brouillon"} » est introuvable.`,
        );
      if (l.kind === "taste" && l.amount !== null)
        throw new Error(
          "Un ingrédient « Au goût » ne peut pas avoir de quantité numérique.",
        );
    }
    if (
      r.status === "ready" &&
      Object.keys(recipeErrors(r, k.ingredients)).length
    )
      throw new Error(
        `${r.title || "La recette"} est marquée complète, mais des renseignements manquent ou un ingrédient figure plusieurs fois.`,
      );
  }
  if (k.draft) {
    unique(
      k.draft.form.ingredients.map((l) => l.id),
      "identifiants de lignes d’ingrédients du brouillon",
    );
    validateSteps(k.draft.form.steps, k.draft.form.cardInstructionStepId);
    for (const l of k.draft.form.ingredients)
      if (l.ingredientId && !ingredientIds.has(l.ingredientId))
        throw new Error("Un ingrédient du brouillon en cours est introuvable.");
  }
  for (const p of k.pantry)
    if (!ingredientIds.has(p.ingredientId))
      throw new Error("Un ingrédient du garde-manger est introuvable.");
  for (const s of k.selection) {
    if (!k.recipes.some((r) => r.id === s.recipeId && r.status === "ready"))
      throw new Error("Une recette choisie est introuvable ou incomplète.");
    if (
      s.scaling.method === "ingredient" &&
      !ingredientIds.has(s.scaling.ingredientId)
    )
      throw new Error(
        "L’ingrédient choisi pour adapter les quantités est introuvable.",
      );
    if (
      s.inputDraft?.ingredientId &&
      !ingredientIds.has(s.inputDraft.ingredientId)
    )
      throw new Error("L’ingrédient de la session en cours est introuvable.");
  }
  return k;
}
export interface Backup {
  format: "cookd-kitchen" | "cookd-recipe";
  version: typeof DATA_VERSION;
  data: Kitchen;
}
export function fullBackup(k: Kitchen): Backup {
  return {
    format: "cookd-kitchen",
    version: DATA_VERSION,
    data: validateKitchen(k),
  };
}
export function recipeBackup(k: Kitchen, r: Recipe): Backup {
  const needed = new Set(r.ingredients.map((l) => l.ingredientId));
  return {
    format: "cookd-recipe",
    version: DATA_VERSION,
    data: validateKitchen({
      ...emptyKitchen(),
      ingredients: k.ingredients.filter((i) => needed.has(i.id)),
      recipes: [r],
      preferences: structuredClone(k.preferences),
    }),
  };
}
export function recipeFilename(title: string): string {
  const normalized = normalizeName(title)
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/\s+/g, "-");
  // Keep even four-byte Unicode characters within common filename limits.
  const stem =
    [...normalized].slice(0, 60).join("").replace(/-+$/, "") || "recette";
  const reserved = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(stem);
  return `${reserved ? "recette-" : ""}${stem}.json`;
}
export function parseBackup(raw: string): Backup {
  if (raw.length > 20_000_000)
    throw new Error("Choisissez une sauvegarde de moins de 20 Mo.");
  let value: unknown;
  try {
    value = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("Ce fichier n’est pas un document JSON valide.");
  }
  const envelope = z
    .object({
      format: z.enum(["cookd-kitchen", "cookd-recipe"]),
      version: z.literal(DATA_VERSION),
      data: z.unknown(),
    })
    .strict()
    .safeParse(value);
  if (!envelope.success)
    throw new Error(
      `Format ou version non compatible. Choisissez une sauvegarde Cookd de version ${DATA_VERSION}. Les anciennes sauvegardes ne sont pas acceptées. Vos données n’ont pas changé.`,
    );
  const k = validateKitchen(envelope.data.data);
  if (
    envelope.data.format === "cookd-recipe" &&
    (k.recipes.length !== 1 ||
      k.pantry.length ||
      k.selection.length ||
      k.draft ||
      k.checked.length)
  )
    throw new Error(
      "Un fichier de recette individuelle doit contenir une seule recette et les définitions de ses ingrédients.",
    );
  return { format: envelope.data.format, version: DATA_VERSION, data: k };
}
export function identicalDefinition(a: Ingredient, b: Ingredient) {
  return (
    a.name === b.name &&
    a.defaultUnit === b.defaultUnit &&
    a.packageAmount === b.packageAmount &&
    JSON.stringify(a.conversionRates) === JSON.stringify(b.conversionRates)
  );
}
export function importChoices(
  current: Kitchen,
  incoming: Kitchen,
): Record<string, string> {
  return Object.fromEntries(
    incoming.ingredients.map((i) => {
      const exact = current.ingredients.find(
        (e) => e.id === i.id && identicalDefinition(e, i),
      );
      const conflict =
        current.ingredients.some((e) => e.id === i.id || sameIdentity(e, i)) ||
        matches(i.name, current.ingredients).length > 0;
      return [i.id, exact?.id || (conflict ? "" : "new")];
    }),
  );
}
export function applyImport(
  current: Kitchen,
  backup: Backup,
  mode: "merge" | "replace",
  choices: Record<string, string>,
  recipeMode: "keep" | "copy",
  previewRevision = current.revision,
): Kitchen {
  if (previewRevision !== current.revision)
    throw new Error(
      "Votre cuisine a changé depuis l’aperçu. Ouvrez de nouveau le fichier pour vérifier l’importation.",
    );
  const incoming = validateKitchen(backup.data);
  if (mode === "replace") {
    if (backup.format !== "cookd-kitchen")
      throw new Error(
        "Seule une sauvegarde complète peut remplacer votre cuisine.",
      );
    return validateKitchen({
      ...structuredClone(incoming),
      revision: current.revision,
    });
  }
  const next = structuredClone(current),
    mapping = new Map<string, string>();
  for (const i of incoming.ingredients) {
    const choice = choices[i.id];
    if (!choice)
      throw new Error(`Choisissez une correspondance pour ${i.name}.`);
    if (choice === "new") {
      const copied = {
        ...structuredClone(i),
        id: next.ingredients.some((e) => e.id === i.id) ? id() : i.id,
      };
      next.ingredients.push(copied);
      mapping.set(i.id, copied.id);
    } else {
      const target = current.ingredients.find((e) => e.id === choice);
      if (!target) throw new Error("Choisissez un ingrédient existant valide.");
      mapping.set(i.id, choice);
    }
  }
  for (const r of incoming.recipes) {
    const duplicate = current.recipes.some((e) => e.id === r.id);
    if (duplicate && recipeMode === "keep") continue;
    const copied = duplicate ? copyRecipe(r) : structuredClone(r);
    const sourceIds = new Set(
      r.ingredients.map((l) => l.ingredientId).filter(Boolean),
    );
    const targetIds = new Set(
      [...sourceIds].map((source) => mapping.get(source!)),
    );
    if (targetIds.size < sourceIds.size)
      throw new Error(
        `La correspondance crée plusieurs quantités du même ingrédient dans « ${r.title} ». Choisissez des ingrédients distincts ou regroupez d’abord les quantités dans la recette source.`,
      );
    copied.ingredients = copied.ingredients.map((l) => ({
      ...l,
      ingredientId: l.ingredientId ? mapping.get(l.ingredientId)! : null,
    }));
    next.recipes.push(copied);
  }
  return validateKitchen(next);
}
