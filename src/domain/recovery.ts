import { units, unitLabel, type Unit } from "./model";

export interface RecoveredRecipe {
  key: string;
  title: string;
  draft: boolean;
  filename: string;
  text: string;
}
export interface RecipeRecovery {
  recipes: RecoveredRecipe[];
  skipped: number;
}
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const readable = (value: unknown): string | null =>
  typeof value === "string" && value.trim()
    ? value
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : null;
const field = (value: unknown, missing: string) =>
  readable(value) ??
  (value === null || value === undefined || value === ""
    ? `[${missing}]`
    : `[${missing} : information illisible]`);

function ingredientNames(value: unknown) {
  const names = new Map<string, Set<string>>();
  if (!Array.isArray(value)) return names;
  for (const item of value) {
    const i = record(item);
    if (typeof i?.id !== "string" || !readable(i.name)) continue;
    const matches = names.get(i.id) || new Set<string>();
    matches.add(readable(i.name)!);
    names.set(i.id, matches);
  }
  return names;
}
function nameFor(
  line: Record<string, unknown>,
  names: ReturnType<typeof ingredientNames>,
) {
  const named = readable(line.name);
  if (named) return named;
  const matches =
    typeof line.ingredientId === "string"
      ? names.get(line.ingredientId)
      : undefined;
  if (!matches?.size) return null;
  return (
    [...matches].join(" / ") + (matches.size > 1 ? " [nom à vérifier]" : "")
  );
}
function ingredientText(
  value: unknown,
  names: ReturnType<typeof ingredientNames>,
) {
  const line = record(value);
  if (!line)
    return `${field(value, "Ingrédient illisible")} — [Quantité et unité manquantes]`;
  const name = nameFor(line, names) ?? "[Nom d’ingrédient manquant]";
  const unit = units.includes(line.unit as Unit)
    ? unitLabel(line.unit as Unit)
    : field(line.unit, "Unité manquante") +
      (readable(line.unit) ? " [unité non reconnue]" : "");
  const amount = field(line.amount, "Quantité manquante");
  const quantity = `${amount} ${unit}`;
  return `${name} : ${
    line.kind === "taste"
      ? `Au goût${readable(line.amount) ? ` [quantité également enregistrée : ${quantity}]` : ""}`
      : quantity
  }`;
}
function partText(value: unknown) {
  const part = record(value);
  if (!part) return readable(value) ?? "[Partie d’étape illisible]";
  if (part.type === "text" || readable(part.text))
    return field(part.text, "Texte manquant");
  const amount = field(part.value, "Valeur manquante");
  const unit =
    part.type === "temperature" && (part.unit === "C" || part.unit === "F")
      ? `°${part.unit}`
      : field(part.unit, "Unité manquante");
  return `${amount} ${unit}${part.type === "duration" || part.type === "temperature" ? "" : " [champ non reconnu]"}`;
}
function stepText(value: unknown) {
  if (readable(value)) return readable(value)!;
  const step = record(value);
  if (!step) return "[Étape illisible]";
  if (Array.isArray(step.parts))
    return step.parts.length
      ? step.parts.map(partText).join("")
      : "[Préparation manquante]";
  return field(step.text, "Texte de préparation manquant");
}

/** Best-effort, read-only text extraction. Never validates or repairs a kitchen. */
export function recoverRecipes(value: unknown): RecipeRecovery {
  const kitchen = record(value);
  const result: RecipeRecovery = { recipes: [], skipped: 0 };
  if (!kitchen) return result;
  const names = ingredientNames(kitchen.ingredients);
  function recover(value: unknown, key: string, activeDraft = false) {
    try {
      const r = record(value);
      if (!r) {
        result.skipped++;
        return;
      }
      const ingredients = Array.isArray(r.ingredients) ? r.ingredients : [];
      const steps = Array.isArray(r.steps)
        ? r.steps
        : readable(r.steps)
          ? [r.steps]
          : [];
      const hasContent =
        [r.title, r.portions, r.description, r.notes, r.source].some((v) =>
          readable(v),
        ) ||
        ingredients.some((v) => {
          const line = record(v);
          return (
            readable(v) ||
            (line && (nameFor(line, names) || readable(line.amount)))
          );
        }) ||
        steps.some((v) => {
          const step = record(v);
          return (
            readable(v) ||
            (step &&
              (readable(step.text) ||
                (Array.isArray(step.parts) &&
                  step.parts.some((v) => {
                    const part = record(v);
                    return (
                      readable(v) ||
                      (part && (readable(part.text) || readable(part.value)))
                    );
                  }))))
          );
        });
      if (!hasContent) {
        result.skipped++;
        return;
      }
      const title = readable(r.title) ?? "[Titre manquant]";
      const draft = activeDraft || r.status === "draft";
      const text = [
        title,
        ...(draft ? ["Brouillon"] : []),
        `Portions : ${field(r.portions, "Portions manquantes")}`,
        ...(readable(r.description)
          ? ["", "Description", readable(r.description)!]
          : []),
        "",
        "Ingrédients",
        ...(ingredients.length
          ? ingredients.map((v) => `- ${ingredientText(v, names)}`)
          : ["[Ingrédients manquants ou illisibles]"]),
        "",
        "Préparation",
        ...(steps.length
          ? steps.map((v, n) => `${n + 1}. ${stepText(v)}`)
          : ["[Préparation manquante ou illisible]"]),
        "",
        "Source ou auteur",
        field(r.source, "Source non renseignée"),
        "",
        "Notes",
        field(r.notes, "Notes non renseignées"),
        "",
      ].join("\n");
      const safeTitle = title
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 90)
        .replace(/[. ]+$/, "");
      result.recipes.push({
        key,
        title,
        draft,
        filename: `${key}-${safeTitle || "sans-titre"}.txt`,
        text,
      });
    } catch {
      // A broken entry must not prevent extraction of the following recipes.
      result.skipped++;
    }
  }
  if (Array.isArray(kitchen.recipes))
    kitchen.recipes.forEach((r, index) => recover(r, `recette-${index + 1}`));
  else if (kitchen.recipes !== null && kitchen.recipes !== undefined)
    result.skipped++;
  if (kitchen.draft !== null && kitchen.draft !== undefined)
    recover(record(kitchen.draft)?.form, "brouillon-en-cours", true);
  return result;
}
