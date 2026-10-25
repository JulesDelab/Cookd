export const units = [
  "g",
  "kg",
  "ml",
  "l",
  "piece",
  "package",
  "cup",
  "tbsp",
  "tsp",
] as const;
export type Unit = (typeof units)[number];
export type BaseUnit = "g" | "ml" | "piece";
export type Form = "as named" | "raw" | "cooked" | "dried";
export interface PackageDefinition {
  id: string;
  label: string;
  netContent: { amount: number; unit: "g" | "ml" } | null;
  usableContent: { amount: number; unit: BaseUnit } | null;
  basis: "usable" | "drained" | "net" | "unspecified";
}
export interface Ingredient {
  id: string;
  name: string;
  aliases: string[];
  form: Form;
  pieceWeightG: number | null;
  purchasePackage: PackageDefinition | null;
}
export interface ConversionSnapshot {
  sourceUnit: "piece" | "package" | "cup" | "tbsp" | "tsp";
  factor: number;
  baseUnit: BaseUnit;
  package: PackageDefinition | null;
  pieceWeightG: number | null;
}
export interface Quantity {
  amount: number | null;
  unit: Unit;
  conversionSnapshot: ConversionSnapshot | null;
}
export interface Line extends Quantity {
  id: string;
  ingredientId: string | null;
  kind: "amount" | "taste";
}
export type TemperatureUnit = "C" | "F";
export type TemperatureDisplay = TemperatureUnit;
export const quantityIncrements = [1, 5, 10, 25, 50] as const;
export const temperatureIncrements = [1, 5, 10, 25] as const;
export interface RoundingPreferences {
  quantityIncrement: (typeof quantityIncrements)[number];
  temperatureIncrement: (typeof temperatureIncrements)[number];
}
export type DurationUnit = "s" | "min" | "h";
export type InstructionPart<T = number | null> =
  | { id: string; type: "text"; text: string }
  | { id: string; type: "duration"; value: T; unit: DurationUnit }
  | { id: string; type: "temperature"; value: T; unit: TemperatureUnit };
export type Step<T = number | null> =
  | { id: string; kind: "text"; text: string }
  | { id: string; kind: "structured"; parts: InstructionPart<T>[] };
export interface Recipe {
  id: string;
  title: string;
  portions: number | null;
  description: string;
  notes: string;
  tags: string[];
  source: string;
  favourite: boolean;
  status: "draft" | "ready";
  ingredients: Line[];
  steps: Step[];
  cardInstructionStepId: string | null;
  updatedAt: string;
}
export interface FormLine extends Omit<Line, "amount" | "ingredientId"> {
  ingredientId: string;
  amount: string;
}
export interface RecipeForm extends Omit<
  Recipe,
  "status" | "updatedAt" | "portions" | "tags" | "ingredients" | "steps"
> {
  portions: string;
  tags: string;
  ingredients: FormLine[];
  steps: Step<string>[];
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
  conversionSnapshot: ConversionSnapshot | null;
}
export interface CookingSession {
  recipeId: string;
  includedInShopping: boolean;
  scaling: Scaling;
  inputDraft: ScalingForm | null;
}
export interface Kitchen {
  schemaVersion: 3;
  revision: number;
  ingredients: Ingredient[];
  recipes: Recipe[];
  draft: Draft | null;
  pantry: PantryItem[];
  selection: CookingSession[];
  checked: string[];
  preferences: {
    subtractPantry: boolean;
    measures: { cup: number | null; tbsp: number | null; tsp: number | null };
    temperatureDisplay: TemperatureDisplay;
    rounding?: RoundingPreferences;
  };
}
export const id = () => crypto.randomUUID();
export const emptyKitchen = (): Kitchen => ({
  schemaVersion: 3,
  revision: 0,
  ingredients: [],
  recipes: [],
  draft: null,
  pantry: [],
  selection: [],
  checked: [],
  preferences: {
    subtractPantry: true,
    measures: { cup: null, tbsp: null, tsp: null },
    temperatureDisplay: "C",
    rounding: { quantityIncrement: 5, temperatureIncrement: 5 },
  },
});
export const newLine = (): FormLine => ({
  id: id(),
  ingredientId: "",
  kind: "amount",
  amount: "",
  unit: "g",
  conversionSnapshot: null,
});
export const newForm = (): RecipeForm => ({
  id: id(),
  title: "",
  portions: "",
  description: "",
  notes: "",
  tags: "",
  source: "",
  favourite: false,
  ingredients: [newLine()],
  steps: [{ id: id(), kind: "text", text: "" }],
  cardInstructionStepId: null,
});
export const positive = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0;
export function parseNumber(s: string): number | null {
  const text = s.trim().replace(",", ".");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}
export const parseAmount = (s: string): number | null => {
  const n = parseNumber(s);
  return positive(n) && n <= 1e9 ? n : null;
};
export const parseTemperature = (s: string): number | null => {
  const n = parseNumber(s);
  return n !== null && Math.abs(n) <= 1e9 ? n : null;
};
export const formLabel: Record<Form, string> = {
  "as named": "Non précisée",
  raw: "crue",
  cooked: "cuite",
  dried: "séchée",
};
export function unitLabel(unit: Unit, amount = 1): string {
  const labels: Record<Unit, string> = {
    g: "g",
    kg: "kg",
    ml: "ml",
    l: "l",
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
export const label = (i: Ingredient) =>
  i.name + (i.form === "as named" ? "" : ` (forme ${formLabel[i.form]})`);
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
    ...fields
  } = structuredClone(r);
  return {
    ...fields,
    portions: r.portions === null ? "" : String(r.portions),
    tags: r.tags.join(", "),
    ingredients: r.ingredients.map((l) => ({
      ...structuredClone(l),
      ingredientId: l.ingredientId || "",
      amount: l.amount === null ? "" : String(l.amount),
    })),
    steps: r.steps.map((s) =>
      s.kind === "text"
        ? { ...s }
        : {
            ...s,
            parts: s.parts.map((p) =>
              p.type === "text"
                ? { ...p }
                : { ...p, value: p.value === null ? "" : String(p.value) },
            ),
          },
    ),
  };
}
export function formToRecipe(f: RecipeForm, status: Recipe["status"]): Recipe {
  return {
    ...structuredClone(f),
    portions: parseAmount(f.portions),
    tags: [
      ...new Set(
        f.tags
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ],
    status,
    ingredients: f.ingredients.map((l) => ({
      ...structuredClone(l),
      ingredientId: l.ingredientId || null,
      amount: l.kind === "taste" ? null : parseAmount(l.amount),
    })),
    steps: f.steps.map((s) =>
      s.kind === "text"
        ? { ...s }
        : {
            ...s,
            parts: s.parts.map((p) =>
              p.type === "text"
                ? { ...p }
                : {
                    ...p,
                    value:
                      p.type === "duration"
                        ? parseAmount(p.value)
                        : parseTemperature(p.value),
                  },
            ),
          },
    ),
    updatedAt: new Date().toISOString(),
  };
}
export function stepComplete(s: Step): boolean {
  if (s.kind === "text") return !!s.text.trim();
  return (
    s.parts.length > 0 &&
    s.parts.some((p) => p.type !== "text" || !!p.text.trim()) &&
    s.parts.every(
      (p) =>
        p.type === "text" ||
        (p.type === "duration"
          ? positive(p.value)
          : p.value !== null && Number.isFinite(p.value)),
    )
  );
}
export function recipeErrors(
  r: Recipe,
  ingredients: Ingredient[],
): Record<string, string> {
  const e: Record<string, string> = {};
  if (!r.title.trim()) e.title = "Donnez un nom à votre recette.";
  if (!positive(r.portions))
    e.portions = "Entrez un nombre de portions supérieur à zéro.";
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
    if (!stepComplete(s))
      e[`step-${n}`] =
        "Complétez le texte et les valeurs de cette étape, ou retirez les champs inutilisés.";
  });
  return e;
}
export function copyRecipe(r: Recipe): Recipe {
  const stepIds = new Map(r.steps.map((s) => [s.id, id()]));
  return {
    ...structuredClone(r),
    id: id(),
    ingredients: r.ingredients.map((l) => ({
      ...structuredClone(l),
      id: id(),
    })),
    steps: r.steps.map((s) =>
      s.kind === "text"
        ? { ...s, id: stepIds.get(s.id)! }
        : {
            ...s,
            id: stepIds.get(s.id)!,
            parts: s.parts.map((p) => ({ ...p, id: id() })),
          },
    ),
    cardInstructionStepId: r.cardInstructionStepId
      ? stepIds.get(r.cardInstructionStepId)!
      : null,
    updatedAt: new Date().toISOString(),
  };
}
