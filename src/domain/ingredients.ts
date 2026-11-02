import { type Ingredient } from "./model";
export const normalizeName = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
export const names = (i: Ingredient) => [normalizeName(i.name)];
export const sameIdentity = (a: Ingredient, b: Ingredient) =>
  normalizeName(a.name) === normalizeName(b.name);
function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a))
    return (
      (Math.min(a.length, b.length) / Math.max(a.length, b.length)) * 0.8 + 0.15
    );
  const grams = (s: string) =>
    new Set(
      Array.from({ length: Math.max(0, s.length - 1) }, (_, i) =>
        s.slice(i, i + 2),
      ),
    );
  const x = grams(a),
    y = grams(b);
  return x.size + y.size
    ? (2 * [...x].filter((g) => y.has(g)).length) / (x.size + y.size)
    : 0;
}
export function matches(query: string, ingredients: Ingredient[]) {
  const q = normalizeName(query);
  if (!q) return [];
  return ingredients
    .map((i) => ({
      ingredient: i,
      score: Math.max(...names(i).map((n) => similarity(q, n))),
      exact: names(i).includes(q),
    }))
    .filter((m) => m.score >= 0.35)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);
}
export function ingredientErrors(i: Ingredient): Record<string, string> {
  const e: Record<string, string> = {};
  if (!normalizeName(i.name)) e.name = "Entrez le nom de l’ingrédient.";
  if (!i.defaultUnit) e.defaultUnit = "Choisissez g, ml ou unité.";
  if (
    i.packageAmount !== null &&
    (!Number.isFinite(i.packageAmount) ||
      i.packageAmount <= 0 ||
      i.packageAmount > 1e12)
  )
    e.packageAmount =
      "Entrez une quantité par emballage supérieure à zéro, ou laissez ce champ vide.";
  return e;
}
