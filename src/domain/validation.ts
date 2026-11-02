import { type Kitchen, type Step, recipeErrors } from "./model";
import { normalizeName } from "./ingredients";
import { kitchenSchema } from "./schema";

export function unique(values: string[], what: string) {
  if (new Set(values).size !== values.length)
    throw new Error(`Doublons dans ce fichier : ${what}.`);
}
function validateSteps(steps: Step[]) {
  unique(
    steps.map((step) => step.id),
    "identifiants d’étapes",
  );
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
    validateSteps(r.steps);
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
    validateSteps(k.draft.form.steps);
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
