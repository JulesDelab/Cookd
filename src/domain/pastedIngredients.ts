import { foldName } from "./ingredients";
import { parseAmount, type BaseUnit, type Unit } from "./model";
import { clean } from "./units";

const quantity =
  /^(?:(?:\d+\s+)?\d+\s*[/⁄]\s*\d+|\d*\s*[¼½¾⅐-⅞]|\d+(?:[.,]\d+)?|[.,]\d+|une?|an?)(?=\s|[\p{L}]|$)/iu;
const matchingUnits: { pattern: RegExp; unit: Unit; factor?: number }[] = [
  {
    pattern:
      /^(?:c(?:uill[eè]res?)?\.?\s*[àa]\s*(?:soupe|table|s\.?)|tbsp\.?|tablespoons?|c[àa]s)(?![\p{L}])/iu,
    unit: "tbsp",
  },
  {
    pattern:
      /^(?:c(?:uill[eè]res?)?\.?\s*[àa]\s*(?:th[ée]|caf[ée]|t\.?|c\.?)|tsp\.?|teaspoons?|c[àa][ct])(?![\p{L}])/iu,
    unit: "tsp",
  },
  { pattern: /^(?:tasses?|cups?)(?![\p{L}])/iu, unit: "cup" },
  {
    pattern: /^(?:kg|kilogrammes?|kilograms?)(?![\p{L}])/iu,
    unit: "g",
    factor: 1000,
  },
  { pattern: /^(?:g|gr|grammes?|grams?)(?![\p{L}])/iu, unit: "g" },
  { pattern: /^(?:ml|millilitres?|milliliters?)(?![\p{L}])/iu, unit: "ml" },
  {
    pattern: /^(?:cl|centilitres?|centiliters?)(?![\p{L}])/iu,
    unit: "ml",
    factor: 10,
  },
  { pattern: /^(?:l|litres?|liters?)(?![\p{L}])/iu, unit: "ml", factor: 1000 },
  {
    pattern: /^(?:pi[eè]ces?|unit[ée]s?|pieces?|units?)(?![\p{L}])/iu,
    unit: "piece",
  },
  {
    pattern: /^(?:emballages?|packages?|paquets?)(?![\p{L}])/iu,
    unit: "package",
  },
];
const taste = /\b(?:au go[ûu]t|to taste)\b/iu;
const pinch =
  /^(?:(?:une|a|\d+)\s+)?(?:pinc[ée]es?|pinch(?:es)?)\s+(?:de\s+|d['’]|of\s+)/iu;
const bullet = /^(?:[-+*•□▢]\s+(?:\[[ x]\]\s+)?|\[[ x]\]\s+)/iu;
const numberMarker = /^(?:[ée]tape\s*|step\s*)?\d+[.):–-](?:\s+|$)/iu;

function plain(text: string) {
  return text
    .trim()
    .replace(/^#{1,6}\s+|[ \t]+#+$/gu, "")
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/gu, "$1$2")
    .trim();
}
function ingredientQuantity(text: string) {
  const match = quantity.exec(text);
  if (!match) return null;
  if (
    /^(?:une?|an?)$/iu.test(match[0]) &&
    !/\s/u.test(text[match[0].length] ?? "")
  )
    return null;
  return match[0];
}

export function parseRecipeIngredient(line: string) {
  let text = plain(line.replace(bullet, "").replace(numberMarker, ""));
  const tasteOnly = taste.test(text) || pinch.test(text);
  text = text
    .replace(/\s*[,;(]?\s*(?:au go[ûu]t|to taste)\s*\)?/iu, "")
    .replace(pinch, "")
    .trim();
  const reversed = /^(.+?)\s*[:–—]\s*([\d¼½¾⅐-⅞].*)$/u.exec(text);
  if (reversed) text = reversed[2] + " " + reversed[1];
  let amount = "";
  let unit: Unit = "piece";
  let invalidAmount = /^[+−-]\s*\d/u.test(text);
  const input = ingredientQuantity(text);
  if (input) {
    amount = /^(?:une?|an?)$/iu.test(input) ? "1" : input;
    text = text.slice(input.length).trim();
    if (/^[/⁄]|^[.,]\d/u.test(text)) invalidAmount = true;
    const matchedUnit = matchingUnits.find(({ pattern }) => pattern.test(text));
    if (matchedUnit) {
      unit = matchedUnit.unit;
      text = text.replace(matchedUnit.pattern, "").trim();
      const value = parseAmount(amount);
      if (matchedUnit.factor && value !== null)
        amount = String(clean(value * matchedUnit.factor));
    }
  }
  const unsupportedUnit =
    !!input &&
    /^(?:oz|ounces?|lb|lbs|pounds?|livres?|fl\.?\s*oz)(?!\p{L})/iu.test(text);
  const name = text
    .replace(/^(?:de\s+|d['’]|of\s+)/iu, "")
    .replace(/[.,;:]$/u, "")
    .trim();
  const kind = !amount || tasteOnly ? "taste" : "amount";
  const problem =
    !foldName(name) || name.length > 250
      ? "Indiquez un nom d’ingrédient de 250 caractères ou moins."
      : unsupportedUnit
        ? "Convertissez cette unité ou précisez la ligne."
        : invalidAmount || (kind === "amount" && parseAmount(amount) === null)
          ? "Indiquez une quantité positive."
          : "";
  return {
    name,
    amount: kind === "taste" ? "" : amount,
    unit,
    kind,
    problem,
  } as const;
}

export function pastedIngredientBaseUnit(unit: Unit): BaseUnit {
  if (unit === "g") return "g";
  if (unit === "piece" || unit === "package") return "piece";
  return "ml";
}

export function pastedIngredientLines(input: string): string[] {
  return input
    .split(/\r\n?|\n/u)
    .map((line) => line.trim())
    .filter((line) => {
      const content = plain(line.replace(bullet, ""));
      return (
        content &&
        !/^[\s*=_-]{3,}$/u.test(content) &&
        !/^ingr[ée]dients?(?:\s*\([^)]*\))?\s*:?$/iu.test(content)
      );
    });
}
