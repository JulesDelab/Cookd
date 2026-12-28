import { id, type RecipeForm, MAX_PREPARATION_TEXT_LENGTH } from "./model";

const maxSteps = 500;
const instructionStart =
  /^(?:ajouter|m[ée]langer|cuire|faire|verser|servir|pr[ée]chauffer|incorporer|add|mix|bake|cook|serve|preheat|stir)\b/iu;

function checkLength(input: string) {
  if (input.length > MAX_PREPARATION_TEXT_LENGTH)
    throw new Error(
      "Collez un texte de 20 000 caractères ou moins. Le texte n’a pas été raccourci.",
    );
}

function withoutEmphasis(line: string): string {
  return line
    .replace(/\*\*(\S(?:[^*]*?\S)?)\*\*/g, "$1")
    .replace(/__(\S(?:[^_]*?\S)?)__/g, "$1")
    .replace(/(?<!\*)\*(\S(?:[^*]*?\S)?)\*(?!\*)/g, "$1")
    .replace(/(?<![\p{L}\p{N}_])_(\S(?:[^_]*?\S)?)_(?![\p{L}\p{N}_])/gu, "$1");
}

/** Organize pasted instructions without rewriting their cooking content. */
export function parsePreparationText(input: string): string[] {
  checkLength(input);
  if (typeof Intl.Segmenter !== "function")
    throw new Error(
      "Ce navigateur ne permet pas de séparer les phrases. Votre texte est conservé; réessayez dans un navigateur à jour.",
    );

  const lines = input
    .replace(/\r\n?/g, "\n")
    .replace(/[\u00a0\u202f]/g, " ")
    .split("\n");
  const blocks: string[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push(paragraph.join(" "));
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index++) {
    let line = withoutEmphasis(lines[index].trim()).trim();
    if (/^(?:(?:\*\s*){3,}|(?:_\s*){3,}|(?:-\s*){3,})$/.test(line)) {
      flush();
      continue;
    }
    const marker = /^(?:[-+*•]\s+|\d+(?:[.)]|\s*:)(?:\s+|$))/.exec(line);
    if (marker) {
      flush();
      line = line.slice(marker[0].length).trim();
      // A Markdown bullet can contain a separate step-number marker.
      line = line.replace(/^\d+(?:[.)]|\s*:)(?:\s+|$)/, "").trim();
    }
    const setextHeading =
      !!line && /^(?:={3,}|-{3,})\s*$/.test(lines[index + 1]?.trim() || "");
    if (
      !line ||
      /^#{1,6}(?:\s|$)/.test(line) ||
      /^(?:pr[ée]paration|[ée]tapes?|instructions?|m[ée]thode|directions?|steps|method)\s*:?$/iu.test(
        line,
      ) ||
      /^[_*`#=-]+$/.test(line) ||
      setextHeading
    ) {
      flush();
      if (setextHeading) index++;
      continue;
    }
    if (instructionStart.test(line)) flush();
    paragraph.push(line);
  }
  flush();

  const segmenter = new Intl.Segmenter("fr-CA", { granularity: "sentence" });
  const steps = blocks.flatMap((block) =>
    Array.from(segmenter.segment(block), ({ segment }) =>
      segment.trim(),
    ).filter(Boolean),
  );
  if (!steps.length)
    throw new Error(
      "Aucune étape à ajouter. Collez au moins une instruction de préparation.",
    );
  if (steps.length > maxSteps)
    throw new Error(
      "Une recette peut contenir au maximum 500 étapes. Réduisez le texte avant de réessayer.",
    );
  return steps;
}

/** Apply edited preview lines directly, without splitting their sentences again. */
export function appendPreparationSteps(form: RecipeForm, preview: string) {
  checkLength(preview);
  const lines = preview
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length)
    throw new Error(
      "Aucune étape à ajouter. Écrivez au moins une ligne dans l’aperçu.",
    );
  const starter = form.steps.length === 1 && !form.steps[0].text.trim();
  const existing = starter ? [] : form.steps;
  if (existing.length + lines.length > maxSteps)
    throw new Error(
      `Cette recette contient déjà ${existing.length} étape(s). Le total ne peut pas dépasser 500 étapes.`,
    );
  const added = lines.map((text) => ({
    id: id(),
    text,
  }));
  return {
    form: {
      ...form,
      steps: [...existing, ...added],
    },
    count: added.length,
    firstStepId: added[0].id,
  };
}
