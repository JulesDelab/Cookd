import type { SessionIssue } from "./domain/sessions";

export function calculationMessage(code: SessionIssue): string {
  const messages: Record<SessionIssue, string> = {
    "missing-quantity": "La quantité est manquante ou invalide.",
    "missing-definition":
      "Une définition de conversion manque. Vérifiez les unités et leurs définitions.",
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
  };
  return messages[code];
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
