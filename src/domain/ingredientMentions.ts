import { type Kitchen, type Recipe, type ScalingForm } from "./model";
import { ingredientNameKey } from "./ingredients";
import { quantityText } from "./display";
import { newSession, resolveSession, updateSessionInput } from "./sessions";

export interface IngredientReference {
  lineId: string;
  name: string;
  quantity: string;
  aliases?: string[];
}
interface IngredientMention {
  text: string;
  ingredients: IngredientReference[];
}

/** Current recipe totals, including the cooking controls' unfinished preview. */
export function recipeIngredientReferences(
  recipe: Recipe,
  kitchen: Kitchen,
  preview?: ScalingForm,
): IngredientReference[] {
  let factor: number | null = 1;
  if (recipe.status === "ready") {
    const saved =
      kitchen.selection.find((s) => s.recipeId === recipe.id) ??
      newSession(recipe);
    const session = preview
      ? updateSessionInput(
          recipe,
          saved,
          preview,
          kitchen.preferences.measures,
          kitchen.ingredients,
        )
      : saved;
    const result = resolveSession(
      recipe,
      session,
      kitchen.preferences.measures,
      kitchen.ingredients,
    );
    factor = "error" in result ? null : result.factor;
  }
  return recipe.ingredients.flatMap((line) => {
    const ingredient = kitchen.ingredients.find(
      (i) => i.id === line.ingredientId,
    );
    if (!ingredient) return [];
    const amount =
      line.amount === null || factor === null ? null : line.amount * factor;
    const quantity =
      line.kind === "taste"
        ? "Au goût"
        : factor === null
          ? "Session à compléter"
          : amount !== null && (!Number.isFinite(amount) || amount > 1e12)
            ? "Quantité trop grande"
            : quantityText(
                { amount, unit: line.unit },
                kitchen.preferences.rounding,
              );
    return [
      {
        lineId: line.id,
        name: ingredient.name,
        quantity,
        ...(ingredient.aliases?.length ? { aliases: ingredient.aliases } : {}),
      },
    ];
  });
}

const fold = (word: string) =>
  word
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("fr")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae");
function words(text: string) {
  return [...text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map((match) => ({
    value: fold(match[0]),
    start: match.index,
    end: match.index + match[0].length,
  }));
}
function sameWord(a: string, b: string) {
  if (a === b) return true;
  const plural = (singular: string, other: string) =>
    singular.length >= 3 &&
    (other === singular + "s" ||
      (singular.endsWith("eau") && other === singular + "x") ||
      (singular.endsWith("al") && other === singular.slice(0, -2) + "aux"));
  return plural(a, b) || plural(b, a);
}

/** Match whole ingredient names and saved aliases while preserving the text. */
export function splitIngredientMentions(
  text: string,
  ingredients: IngredientReference[],
): IngredientMention[] {
  const tokens = words(text);
  const candidates = ingredients
    .flatMap((ingredient) =>
      [ingredient.name, ...(ingredient.aliases ?? [])].map((name, index) => ({
        ingredient,
        words: words(name),
        alias: index > 0,
      })),
    )
    .filter((candidate) => candidate.words.length > 0)
    .sort((a, b) => b.words.length - a.words.length);
  const parts: IngredientMention[] = [];
  let offset = 0;
  for (let index = 0; index < tokens.length; index++) {
    const matches = candidates.filter((candidate) =>
      candidate.words.every((word, n) => {
        const token = tokens[index + n];
        return (
          token &&
          (sameWord(word.value, token.value) ||
            (candidate.alias &&
              ingredientNameKey(word.value) ===
                ingredientNameKey(token.value))) &&
          (n === 0 ||
            /^[\s'’\p{Pd}]*$/u.test(
              text.slice(tokens[index + n - 1].end, token.start),
            ))
        );
      }),
    );
    if (!matches.length) continue;
    const length = matches[0].words.length;
    const start = tokens[index].start,
      end = tokens[index + length - 1].end;
    if (start > offset)
      parts.push({ text: text.slice(offset, start), ingredients: [] });
    parts.push({
      text: text.slice(start, end),
      ingredients: [
        ...new Set(
          matches
            .filter((candidate) => candidate.words.length === length)
            .map((candidate) => candidate.ingredient),
        ),
      ],
    });
    offset = end;
    index += length - 1;
  }
  if (offset < text.length || !parts.length)
    parts.push({ text: text.slice(offset), ingredients: [] });
  return parts;
}
