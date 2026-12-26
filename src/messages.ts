import { type Kitchen, type Unit, label, unitLabel } from "./domain/model";
import { type CalculationIssue } from "./domain/shopping";
import { type SessionIssue } from "./domain/sessions";
import { quantityText } from "./domain/display";
export function calculationMessage(
  code: CalculationIssue["code"] | SessionIssue,
  unit?: Unit,
): string {
  const messages: Record<CalculationIssue["code"], string> = {
    "missing-quantity": "La quantité est manquante ou invalide.",
    "missing-definition": unit
      ? `Aucun équivalent compatible n’est défini pour « ${unitLabel(unit)} ». La quantité saisie est conservée.`
      : "Une définition de conversion manque. Vérifiez les unités et leurs définitions.",
    "too-large": "La quantité est trop grande pour un calcul fiable.",
    "incomplete-session":
      "Complétez les quantités de cette session pour recalculer les besoins.",
    "incomplete-recipe":
      "Complétez et enregistrez cette recette avant de l’adapter.",
    "missing-anchor":
      "L’ingrédient choisi ne figure plus dans la recette. Choisissez-en un autre.",
    "duplicate-anchor":
      "Cet ingrédient figure plusieurs fois. Regroupez ses quantités dans la recette avant de l’utiliser pour adapter les quantités.",
    "qualitative-anchor":
      "Un ingrédient « Au goût » ne peut pas servir de base au calcul.",
    "incompatible-target":
      "La quantité à utiliser et la quantité de la recette ont des unités incompatibles.",
    "missing-ingredient": "Un ingrédient de cette recette est introuvable.",
    "incompatible-stock":
      "Certaines provisions ne peuvent pas être soustraites : leur quantité ou leur conversion est à vérifier.",
    "incompatible-requirements":
      "Les besoins utilisent des unités incompatibles et restent affichés séparément.",
  };
  return messages[code];
}
export function issueText(
  k: Pick<Kitchen, "ingredients" | "pantry" | "preferences"> & {
    recipes: Pick<Kitchen["recipes"][number], "id" | "title">[];
  },
  issue: CalculationIssue,
): string {
  const ingredient = k.ingredients.find((i) => i.id === issue.ingredientId),
    recipe = k.recipes.find((r) => r.id === issue.recipeId);
  const stock =
    issue.code === "incompatible-stock"
      ? k.pantry.find((p) => p.ingredientId === issue.ingredientId)
      : undefined;
  const rounding = k.preferences.rounding;
  return [
    ingredient && label(ingredient),
    recipe?.title,
    calculationMessage(issue.code, issue.unit),
    issue.quantity && `Quantité : ${quantityText(issue.quantity, rounding)}`,
    issue.quantities &&
      `Besoins des recettes : ${issue.quantities.map((q) => quantityText(q, rounding)).join(" + ")}`,
    stock?.mode === "measured" &&
      `Provisions saisies : ${stock.quantities.map((q) => quantityText(q, rounding)).join(" + ")}`,
  ]
    .filter(Boolean)
    .join(" — ");
}
// Browser errors are localized here; recipe text and stored values are never translated.
export function errorMessage(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "QuotaExceededError")
      return "L’espace de stockage est insuffisant. Gardez cette fenêtre ouverte et exportez une sauvegarde.";
    if (error.name === "SecurityError" || error.name === "NotAllowedError")
      return "Le navigateur bloque cette opération. Vérifiez les autorisations de stockage et de fichiers de Cookd.";
    if (error.name === "NotReadableError")
      return "Impossible de lire ce fichier. Vérifiez qu’il est accessible sur cet appareil.";
    return "Le navigateur n’a pas pu terminer cette opération. Gardez vos modifications ouvertes et réessayez.";
  }
  return error instanceof Error
    ? error.message
    : "L’opération a échoué. Gardez vos modifications ouvertes et réessayez.";
}
