import { useState } from "react";
import { foldName } from "../domain/ingredients";
import {
  MAX_PREPARATION_TEXT_LENGTH,
  unitLabel,
  type Ingredient,
} from "../domain/model";
import {
  parseRecipeIngredient,
  pastedIngredientLines,
} from "../domain/pastedIngredients";
import { parsePreparationText } from "../domain/pastedPreparation";
import { errorMessage } from "../messages";
import { ErrorText, Modal } from "./common";

export function RecipePasteDialog({
  section,
  ingredients,
  onApply,
  onClose,
}: {
  section: "ingredients" | "steps";
  ingredients: Ingredient[];
  onApply: (preview: string, replace: boolean) => void | Promise<void>;
  onClose: () => void;
}) {
  const [input, setInput] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [failure, setFailure] = useState("");
  const [applying, setApplying] = useState(false);
  const importingIngredients = section === "ingredients";
  const text = preview ?? input;
  const tooLong = text.length > MAX_PREPARATION_TEXT_LENGTH;
  const lines =
    preview === null || tooLong
      ? []
      : importingIngredients
        ? pastedIngredientLines(preview)
        : preview.split(/\r\n?|\n/u).filter((line) => line.trim());
  const recognized = importingIngredients
    ? lines.map((line) => ({
        line,
        ...parseRecipeIngredient(line),
      }))
    : [];
  const names = new Set(
    importingIngredients ? ingredients.map(({ name }) => foldName(name)) : [],
  );
  const invalidIngredient = recognized.some(({ problem }) => problem);
  const limitError =
    "Collez un texte de 20 000 caractères ou moins. Le texte n’a pas été raccourci.";

  function review() {
    try {
      const next = importingIngredients
        ? pastedIngredientLines(input)
        : parsePreparationText(input);
      if (!next.length)
        throw new Error("Collez au moins un ingrédient, un par ligne.");
      setPreview(next.join("\n"));
      setFailure("");
    } catch (error) {
      setFailure(errorMessage(error));
    }
  }

  async function apply(replace: boolean) {
    if (preview === null || applying) return;
    setApplying(true);
    setFailure("");
    try {
      await onApply(preview, replace);
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setApplying(false);
    }
  }

  return (
    <Modal
      title={
        preview === null
          ? importingIngredients
            ? "Coller des ingrédients"
            : "Coller des étapes"
          : importingIngredients
            ? "Vérifier les ingrédients"
            : "Vérifier les étapes"
      }
      onClose={() => {
        if (!applying) onClose();
      }}
      className="cookbook-dialog"
    >
      <fieldset className="form-stack" disabled={applying}>
        <label>
          {preview === null
            ? importingIngredients
              ? "Un ingrédient par ligne"
              : "Texte de préparation"
            : importingIngredients
              ? `Ingrédients (${lines.length})`
              : `Étapes (${lines.length})`}
          <textarea
            data-autofocus
            rows={preview === null ? 9 : 6}
            value={text}
            placeholder={
              importingIngredients
                ? "Ex. : 200 g de farine"
                : "Collez les étapes de préparation"
            }
            aria-invalid={tooLong || invalidIngredient}
            onChange={(event) => {
              if (preview === null) setInput(event.target.value);
              else setPreview(event.target.value);
              setFailure("");
            }}
          />
        </label>
        {!!recognized.length && (
          <ul className="cookbook-paste-preview">
            {recognized.map((ingredient, index) => (
              <li key={index}>
                {ingredient.problem ? (
                  <>
                    <span>{ingredient.line}</span>
                    <ErrorText>{ingredient.problem}</ErrorText>
                  </>
                ) : (
                  <>
                    {ingredient.name} ·{" "}
                    {ingredient.kind === "taste"
                      ? "Au goût"
                      : ingredient.amount + " " + unitLabel(ingredient.unit)}
                    {!names.has(foldName(ingredient.name)) && (
                      <em> · Nouveau</em>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <ErrorText>{failure || (tooLong ? limitError : undefined)}</ErrorText>
        <div className="actions">
          <button type="button" className="text-button" onClick={onClose}>
            Annuler
          </button>
          {preview === null ? (
            <button
              type="button"
              className="filled-button"
              disabled={!input.trim() || tooLong}
              onClick={review}
            >
              Prévisualiser
            </button>
          ) : (
            <>
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  setPreview(null);
                  setFailure("");
                }}
              >
                Modifier le texte
              </button>
              <button
                type="button"
                className="ghost-button"
                disabled={!lines.length || invalidIngredient}
                onClick={() => void apply(true)}
              >
                {importingIngredients
                  ? "Remplacer les ingrédients"
                  : "Remplacer les étapes"}
              </button>
              <button
                type="button"
                className="filled-button"
                disabled={!lines.length || invalidIngredient}
                onClick={() => void apply(false)}
              >
                Ajouter à la suite
              </button>
            </>
          )}
        </div>
      </fieldset>
      {applying && <p role="status">Importation du texte…</p>}
    </Modal>
  );
}
