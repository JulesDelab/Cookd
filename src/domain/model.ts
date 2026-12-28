import { DATA_VERSION } from "../version";

export const MAX_PREPARATION_TEXT_LENGTH = 20_000;
export const MAX_RECIPE_TIME_MINUTES = 2_147_483_647;
export const MAX_RECIPE_NOTES_LENGTH = 60_100;

export const units = [
  "g",
  "ml",
  "piece",
  "cup",
  "tbsp",
  "tsp",
  "package",
] as const;
export type Unit = (typeof units)[number];
export type BaseUnit = "g" | "ml" | "piece";
export interface IngredientRate {
  from: Unit;
  to: Unit;
  factor: number;
}
export interface Ingredient {
  id: string;
  name: string;
  defaultUnit: BaseUnit;
  packageAmount: number | null;
  conversionRates: IngredientRate[];
}
export interface Quantity {
  amount: number | null;
  unit: Unit;
}
interface Line extends Quantity {
  id: string;
  ingredientId: string | null;
  kind: "amount" | "taste";
}
export type TemperatureUnit = "C" | "F";
export const quantityIncrements = [1, 5, 10, 25, 50] as const;
export const temperatureIncrements = [1, 5, 10, 25] as const;
export interface RoundingPreferences {
  quantityIncrement: (typeof quantityIncrements)[number];
  temperatureIncrement: (typeof temperatureIncrements)[number];
}
export interface Step {
  id: string;
  text: string;
}
export interface Recipe {
  id: string;
  title: string;
  portions: number | null;
  prepMinutes?: number | null;
  cookMinutes?: number | null;
  notes: string;
  favourite: boolean;
  status: "draft" | "ready";
  ingredients: Line[];
  steps: Step[];
  updatedAt: string;
}
export interface FormLine extends Omit<Line, "amount" | "ingredientId"> {
  ingredientId: string;
  amount: string;
}
export interface RecipeForm extends Omit<
  Recipe,
  | "status"
  | "updatedAt"
  | "portions"
  | "prepMinutes"
  | "cookMinutes"
  | "ingredients"
  | "steps"
> {
  portions: string;
  prepMinutes?: string;
  cookMinutes?: string;
  ingredients: FormLine[];
  steps: Step[];
}
export interface Draft {
  form: RecipeForm;
  updatedAt: string;
}
export type Availability = "available" | "low" | "unavailable" | "unknown";
export type PantryItem =
  | { ingredientId: string; mode: "measured"; quantities: Quantity[] }
  | { ingredientId: string; mode: "availability"; availability: Availability };
export type Scaling =
  | { method: "portions"; portions: number }
  | { method: "ingredient"; ingredientId: string; target: Quantity };
export interface ScalingForm {
  method: "portions" | "ingredient";
  portions: string;
  ingredientId: string;
  amount: string;
  unit: Unit;
}
export interface CookingSession {
  recipeId: string;
  includedInShopping: boolean;
  scaling: Scaling;
  inputDraft: ScalingForm | null;
}
export interface Kitchen {
  schemaVersion: typeof DATA_VERSION;
  revision: number;
  ingredients: Ingredient[];
  recipes: Recipe[];
  draft: Draft | null;
  pantry: PantryItem[];
  selection: CookingSession[];
  checked: string[];
  preferences: {
    subtractPantry: boolean;
    measures: { cup: number; tbsp: number; tsp: number };
    temperatureDisplay: TemperatureUnit;
    rounding: RoundingPreferences;
  };
}
export const id = () => crypto.randomUUID();
export const defaultPreferences = (): Kitchen["preferences"] => ({
  subtractPantry: true,
  measures: { cup: 250, tbsp: 15, tsp: 5 },
  temperatureDisplay: "C",
  rounding: { quantityIncrement: 5, temperatureIncrement: 5 },
});
export const emptyKitchen = (): Kitchen => ({
  schemaVersion: DATA_VERSION,
  revision: 0,
  ingredients: [],
  recipes: [],
  draft: null,
  pantry: [],
  selection: [],
  checked: [],
  preferences: defaultPreferences(),
});
export const newLine = (): FormLine => ({
  id: id(),
  ingredientId: "",
  kind: "amount",
  amount: "",
  unit: "g",
});
export const newForm = (): RecipeForm => ({
  id: id(),
  title: "",
  portions: "",
  notes: "",
  favourite: false,
  ingredients: [newLine()],
  steps: [{ id: id(), text: "" }],
});
export const positive = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0;
// Expand just the fraction glyph so "1½" doesn't normalize to "11⁄2".
function expandFraction(value: string) {
  const glyph = /^([+-]?)(\d*)\s*([¼½¾⅐-⅞])$/u.exec(value);
  if (!glyph) return value;
  const [, sign, whole, part] = glyph;
  return sign + (whole ? whole + " " : "") + part.normalize("NFKC");
}
export function parseNumber(s: string): number | null {
  const text = s.trim().replace(",", ".");
  const fraction = /^([+-]?)(?:(\d+)\s+)?(\d+)\s*[/⁄]\s*(\d+)$/u.exec(
    expandFraction(text),
  );
  if (fraction) {
    const whole = Number(fraction[2] ?? 0);
    const numerator = Number(fraction[3]);
    const denominator = Number(fraction[4]);
    if (
      !denominator ||
      ![whole, numerator, denominator].every(Number.isSafeInteger)
    )
      return null;
    if (fraction[2] && numerator >= denominator) return null;
    return (fraction[1] === "-" ? -1 : 1) * (whole + numerator / denominator);
  }
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}
export const parseAmount = (s: string): number | null => {
  const n = parseNumber(s);
  return positive(n) && n <= 1e12 ? n : null;
};
export function unitLabel(unit: Unit, amount = 1): string {
  const labels: Record<Unit, string> = {
    g: "g",
    ml: "ml",
    piece: "unité",
    package: "emballage",
    cup: "tasse",
    tbsp: "c. à soupe",
    tsp: "c. à thé",
  };
  return (
    labels[unit] +
    (["piece", "package", "cup"].includes(unit) && amount > 1 ? "s" : "")
  );
}
export const label = (i: Ingredient) => i.name;
export const displayNumber = (n: number) =>
  Math.abs(n) > 0 && Math.abs(n) < 0.001
    ? n.toLocaleString("fr-CA", { maximumSignificantDigits: 3 })
    : n.toLocaleString("fr-CA", { maximumFractionDigits: 3 });
export const availabilityLabel: Record<Availability, string> = {
  available: "Disponible",
  low: "Presque épuisé",
  unavailable: "Non disponible",
  unknown: "À vérifier",
};
export function recipeToForm(r: Recipe): RecipeForm {
  const {
    status: _status,
    updatedAt: _updatedAt,
    prepMinutes,
    cookMinutes,
    ...fields
  } = structuredClone(r);
  return {
    ...fields,
    portions: r.portions === null ? "" : String(r.portions),
    ...(prepMinutes === undefined
      ? {}
      : { prepMinutes: prepMinutes?.toString() ?? "" }),
    ...(cookMinutes === undefined
      ? {}
      : { cookMinutes: cookMinutes?.toString() ?? "" }),
    ingredients: r.ingredients.map((l) => ({
      ...structuredClone(l),
      ingredientId: l.ingredientId || "",
      amount: l.amount === null ? "" : String(l.amount),
    })),
  };
}
// A trailing decimal separator is useful while typing, but a final save
// would silently strip it when replacing the raw editor with numbers.
function completedAmount(input: string) {
  return /[.,]$/.test(input.trim()) ? null : parseAmount(input);
}

function recipeMinutes(input: string) {
  const text = input.trim();
  if (!text) return null;
  return /^\d+$/.test(text) ? Number(text) : NaN;
}

export function formToRecipe(f: RecipeForm, status: Recipe["status"]): Recipe {
  const { prepMinutes, cookMinutes, ...fields } = structuredClone(f);
  return {
    ...fields,
    portions: completedAmount(f.portions),
    ...(prepMinutes === undefined
      ? {}
      : { prepMinutes: recipeMinutes(prepMinutes) }),
    ...(cookMinutes === undefined
      ? {}
      : { cookMinutes: recipeMinutes(cookMinutes) }),
    status,
    ingredients: f.ingredients.map((l) => ({
      ...structuredClone(l),
      ingredientId: l.ingredientId || null,
      amount: l.kind === "taste" ? null : completedAmount(l.amount),
    })),
    updatedAt: new Date().toISOString(),
  };
}
export function recipeErrors(
  r: Recipe,
  ingredients: Ingredient[],
): Record<string, string> {
  const e: Record<string, string> = {};
  if (!r.title.trim()) e.title = "Donnez un nom à votre recette.";
  if (!positive(r.portions) || r.portions > 1e9)
    e.portions = "Entrez un nombre de portions positif, jusqu’à 1 000 000 000.";
  for (const field of ["prepMinutes", "cookMinutes"] as const) {
    const minutes = r[field];
    if (
      minutes != null &&
      (!Number.isInteger(minutes) ||
        minutes < 0 ||
        minutes > MAX_RECIPE_TIME_MINUTES)
    )
      e[field] = "Entrez un nombre entier de minutes valide.";
  }
  if (!r.ingredients.length) e.ingredients = "Ajoutez au moins un ingrédient.";
  const seen = new Set<string>();
  r.ingredients.forEach((l, n) => {
    if (!ingredients.some((i) => i.id === l.ingredientId))
      e[`ingredient-${n}`] = "Choisissez ou créez un ingrédient.";
    if (l.ingredientId && seen.has(l.ingredientId))
      e[`ingredient-${n}`] =
        "Regroupez cet ingrédient pour conserver une seule quantité par recette.";
    if (l.ingredientId) seen.add(l.ingredientId);
    if (l.kind === "amount" && !positive(l.amount))
      e[`amount-${n}`] =
        "Entrez une quantité supérieure à zéro, ou choisissez « Au goût ».";
  });
  if (!r.steps.length) e.steps = "Ajoutez au moins une étape de préparation.";
  r.steps.forEach((s, n) => {
    if (!s.text.trim())
      e[`step-${n}`] = "Écrivez cette étape de préparation, ou retirez-la.";
  });
  return e;
}
