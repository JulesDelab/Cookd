import { type Kitchen, type Unit, label, unitLabel } from "./domain/model";
import { type CalculationIssue } from "./domain/shopping";
import { type SessionIssue } from "./domain/sessions";
export function calculationMessage(
  code: CalculationIssue["code"] | SessionIssue,
  unit?: Unit,
): string {
  const messages: Record<CalculationIssue["code"], string> = {
    "missing-quantity": "La quantité est manquante ou invalide.",
    "missing-definition": unit
      ? `Définissez la conversion de « ${unitLabel(unit)} », puis appliquez-la explicitement à cette quantité.`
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
export function issueText(k: Kitchen, issue: CalculationIssue): string {
  const ingredient = k.ingredients.find((i) => i.id === issue.ingredientId),
    recipe = k.recipes.find((r) => r.id === issue.recipeId);
  return [
    ingredient && label(ingredient),
    recipe?.title,
    calculationMessage(issue.code, issue.unit),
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
