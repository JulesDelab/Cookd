import { type Ingredient, type Form, label } from "./model";
export const normalizeName = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
export const names = (i: Ingredient) =>
  [i.name, ...i.aliases].map(normalizeName);
export const sameIdentity = (a: Ingredient, b: Ingredient) =>
  a.form === b.form && names(a).some((n) => names(b).includes(n));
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
export function matches(query: string, ingredients: Ingredient[], form?: Form) {
  const q = normalizeName(query);
  if (!q) return [];
  return ingredients
    .filter((i) => !form || i.form === form)
    .map((i) => ({
      ingredient: i,
      score: Math.max(...names(i).map((n) => similarity(q, n))),
      exact: names(i).includes(q),
    }))
    .filter((m) => m.score >= 0.35)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);
}
export function ingredientErrors(
  i: Ingredient,
  existing: Ingredient[],
): Record<string, string> {
  const e: Record<string, string> = {};
  if (!normalizeName(i.name)) e.name = "Entrez le nom de l’ingrédient.";
  if (new Set(names(i)).size !== names(i).length)
    e.aliases = "Utilisez des noms distincts, différents du nom principal.";
  const collision = existing.find(
    (other) => other.id !== i.id && sameIdentity(i, other),
  );
  if (collision)
    e.name = `Ce nom est déjà associé à ${label(collision)}. Choisissez ou modifiez cet ingrédient.`;
  if (
    i.pieceWeightG !== null &&
    (!Number.isFinite(i.pieceWeightG) || i.pieceWeightG <= 0)
  )
    e.pieceWeight = "Entrez un poids par unité supérieur à zéro.";
  if (i.purchasePackage) {
    if (!i.purchasePackage.label.trim())
      e.purchasePackage = "Nommez ce format d’achat.";
    for (const q of [
      i.purchasePackage.usableContent,
      i.purchasePackage.netContent,
    ]) {
      if (q && (!Number.isFinite(q.amount) || q.amount <= 0 || q.amount > 1e9))
        e.purchasePackage =
          "Entrez des quantités par emballage supérieures à zéro, ou laissez-les inconnues.";
    }
  }
  return e;
}
