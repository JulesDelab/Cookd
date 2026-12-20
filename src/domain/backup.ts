import { z } from "zod";
import { DATA_VERSION } from "../version";
import {
  emptyKitchen,
  id,
  copyRecipe,
  type Kitchen,
  type Ingredient,
  type Recipe,
} from "./model";
import { sameIdentity, normalizeName, matches } from "./ingredients";
import { validateKitchen } from "./validation";
export { validateKitchen, unique } from "./validation";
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
// Export and import share the same schema bounds, including per-step text limits.
// A valid kitchen can span many recipes and exceed 20 MB in UTF-8.
export async function readBackup(file: Blob): Promise<Backup> {
  let text: string;
  try {
    text = await file.text();
  } catch {
    throw new Error(
      "Impossible de lire cette sauvegarde. Vérifiez le fichier et la mémoire disponible.",
    );
  }
  return parseBackup(text);
}
export function parseBackup(raw: string): Backup {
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
      `Format ou version non compatible. Choisissez une sauvegarde Cookd de version ${DATA_VERSION}. Vos données n’ont pas changé.`,
    );
  const data = envelope.data.data;
  if (
    !data ||
    typeof data !== "object" ||
    !("schemaVersion" in data) ||
    data.schemaVersion !== envelope.data.version
  )
    throw new Error(
      "Format ou version non compatible. La version du fichier ne correspond pas à celle des données.",
    );
  const k = validateKitchen(data);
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
    return { ...incoming, revision: current.revision };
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
