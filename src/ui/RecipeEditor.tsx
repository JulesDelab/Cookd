import type { Update } from "../storage/changes";
import type { AutosaveState } from "../storage/autosave";
import { useRef, useState } from "react";
import { errorMessage } from "../messages";
import {
  type Kitchen,
  type Ingredient,
  type RecipeForm,
  type FormLine,
  MAX_RECIPE_NOTES_LENGTH,
  newLine,
  id,
  formToRecipe,
  recipeErrors,
  parseAmount,
  displayNumber,
  unitLabel,
} from "../domain/model";
import { RecipeIngredientInput } from "./RecipeIngredientInput";
import { QuantityDialog, recipeQuantityLabel } from "./RecipeQuantity";
import { RecipeReorderHandle } from "./RecipeReorderHandle";
import { RecipeActions } from "./RecipeActions";
import { RecipeFavouriteButton } from "./RecipeFavouriteButton";
import { RecipePasteDialog } from "./RecipePasteDialog";
import { foldName, matchesIngredientName } from "../domain/ingredients";
import {
  parseRecipeIngredient,
  pastedIngredientLines,
  pastedIngredientBaseUnit,
} from "../domain/pastedIngredients";
import { ErrorText, move, download, Modal } from "./common";
import { fullBackup } from "../domain/backup";
import { combineQuantities } from "../domain/units";
import { InstructionEditor } from "./Instructions";
import { appendPreparationSteps } from "../domain/pastedPreparation";
import { parseSavedForm, recipeDraftSchema } from "../app/schema";

const recipeRowLimit = 500;
const newStep = () => ({ id: id(), text: "" });

function withoutStarterRows(form: RecipeForm): RecipeForm {
  const ingredients = [...form.ingredients];
  const steps = [...form.steps];
  while (ingredients.length) {
    const last = ingredients[ingredients.length - 1];
    if (
      last.ingredientId ||
      last.amount ||
      last.kind !== "amount" ||
      last.unit !== "g"
    )
      break;
    ingredients.pop();
  }
  while (steps.at(-1)?.text === "") steps.pop();
  return { ...form, ingredients, steps };
}

export function RecipeEditor({
  initial,
  kitchen,
  update,
  resolvePasteIngredients,
  onClose,
  flush,
  leaving,
  scheduleDraft,
  failDraft,
  draftSaved,
  draftState,
  draftError,
  recipeActions,
  onSaveBarHeightChange,
}: {
  initial: RecipeForm;
  kitchen: Kitchen;
  update: Update;
  resolvePasteIngredients: (proposed: Ingredient[]) => Promise<Ingredient[]>;
  onClose: (message: string, recipeId?: string) => void;
  flush: () => Promise<void>;
  leaving: boolean;
  scheduleDraft: (form: RecipeForm) => void;
  failDraft: (form: RecipeForm, failure: unknown) => void;
  draftSaved: () => void;
  draftState: AutosaveState;
  draftError: string;
  onSaveBarHeightChange: (height: number) => void;
  recipeActions: {
    editing: boolean;
    save: (currentForm: () => RecipeForm) => Promise<string>;
    discard: () => Promise<void>;
  };
}) {
  const [form, setForm] = useState(() => withoutStarterRows(initial)),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [saveError, setSaveError] = useState(""),
    [saving, setSaving] = useState(false),
    [discarding, setDiscarding] = useState(false),
    [pasting, setPasting] = useState<"ingredients" | "steps">(),
    [quantityId, setQuantityId] = useState<string>(),
    [dropTarget, setDropTarget] = useState<string>(),
    [preparationNotice, setPreparationNotice] = useState(""),
    [editorNotice, setEditorNotice] = useState("");
  const [ingredientEntry, setIngredientEntry] = useState(newLine);
  const [stepEntry, setStepEntry] = useState(newStep);
  const ingredientRows =
    form.ingredients.length < recipeRowLimit
      ? [...form.ingredients, ingredientEntry]
      : form.ingredients;
  const stepRows =
    form.steps.length < recipeRowLimit
      ? [...form.steps, stepEntry]
      : form.steps;
  const latest = useRef(form),
    ingredientPasteButton = useRef<HTMLButtonElement>(null),
    stepPasteButton = useRef<HTMLButtonElement>(null),
    editor = useRef<HTMLElement>(null);
  function change(next: RecipeForm) {
    setSaveError("");
    if (Object.keys(errors).length) {
      setErrors({});
      setSaveError("");
    }
    setForm(next);
    latest.current = next;
    scheduleDraft(next);
  }
  const patch = (key: keyof RecipeForm, value: unknown) =>
    change({ ...form, [key]: value });
  function row(lineId: string, changes: Partial<FormLine>) {
    const current = latest.current;
    change({
      ...current,
      ingredients: current.ingredients.map((line) =>
        line.id === lineId ? { ...line, ...changes } : line,
      ),
    });
  }
  function chooseIngredient(
    lineId: string,
    ingredientId: string,
    created?: Ingredient,
  ) {
    const current = latest.current;
    const adding = lineId === ingredientEntry.id;
    const index = current.ingredients.findIndex((line) => line.id === lineId);
    const line = adding ? ingredientEntry : current.ingredients[index];
    if (!line || (adding && current.ingredients.length >= recipeRowLimit))
      return;
    const duplicate = current.ingredients.find(
      (l, n) => n !== index && l.ingredientId === ingredientId,
    );
    if (duplicate) {
      if (!adding && !line.ingredientId && !line.amount.trim())
        change({
          ...current,
          ingredients: current.ingredients.filter((_, n) => n !== index),
        });
      setEditorNotice(
        "Cet ingrédient est déjà présent. Modifiez sa quantité dans la ligne existante.",
      );
      requestAnimationFrame(() =>
        document.getElementById(`amount-${duplicate.id}`)?.focus(),
      );
      return;
    }
    const ingredient =
      created || kitchen.ingredients.find((i) => i.id === ingredientId);
    const unit =
      ingredientId !== line.ingredientId &&
      !line.amount.trim() &&
      ingredient?.defaultUnit
        ? ingredient.defaultUnit
        : line.unit;
    const next = { ...line, ingredientId, unit };
    change({
      ...current,
      ingredients: adding
        ? [...current.ingredients, next]
        : current.ingredients.map((item) => (item.id === lineId ? next : item)),
    });
    if (adding) setIngredientEntry(newLine());
  }
  function changeStep(next: RecipeForm["steps"][number]) {
    const current = latest.current;
    if (next.id === stepEntry.id) {
      if (!next.text || current.steps.length >= recipeRowLimit) return;
      change({ ...current, steps: [...current.steps, next] });
      setStepEntry(newStep());
    } else {
      change({
        ...current,
        steps: current.steps.map((step) => (step.id === next.id ? next : step)),
      });
    }
  }
  const duplicateIds = [
    ...new Set(form.ingredients.map((l) => l.ingredientId).filter(Boolean)),
  ].filter(
    (ingredientId) =>
      form.ingredients.filter((l) => l.ingredientId === ingredientId).length >
      1,
  );
  async function save() {
    const r = formToRecipe(latest.current, "ready");
    const found = recipeErrors(r, kitchen.ingredients);
    setErrors(found);
    if (Object.keys(found).length) {
      setSaveError(
        "Vérifiez les champs indiqués. Vous pouvez revenir à « Mes recettes » et reprendre votre brouillon plus tard.",
      );
      requestAnimationFrame(() =>
        editor.current
          ?.querySelector<HTMLElement>('[aria-invalid="true"]')
          ?.focus(),
      );
      return;
    }
    const raw = recipeDraftSchema.safeParse({
      form: latest.current,
      base: null,
    });
    const parsed = raw.success ? parseSavedForm(raw.data.form) : raw;
    if (!parsed.success) {
      setSaveError("Vérifiez le contenu et les limites du formulaire.");
      return;
    }
    setSaving(true);
    setSaveError("");
    try {
      const recipeId = await recipeActions.save(() => latest.current);
      draftSaved();
      onClose("Recette enregistrée.", recipeId);
    } catch (e) {
      failDraft(latest.current, e);
      setSaveError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }
  async function discard() {
    setSaving(true);
    try {
      await recipeActions.discard();
      draftSaved();
      onClose("Brouillon abandonné.");
    } catch (e) {
      failDraft(latest.current, e);
      setSaveError(errorMessage(e));
      setDiscarding(false);
    } finally {
      setSaving(false);
    }
  }
  async function leave() {
    setSaving(true);
    try {
      await flush();
      onClose("Votre brouillon est enregistré.");
    } catch (e) {
      setSaveError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }
  const quantityLine = form.ingredients.find(({ id }) => id === quantityId);
  const quantityIngredient = kitchen.ingredients.find(
    ({ id }) => id === quantityLine?.ingredientId,
  );
  function closeQuantity() {
    setQuantityId(undefined);
    requestAnimationFrame(() =>
      document.getElementById(`amount-${quantityId}`)?.focus(),
    );
  }
  function removeIngredient(lineId: string) {
    const index = form.ingredients.findIndex(({ id }) => id === lineId);
    const next = form.ingredients[index + 1] ?? form.ingredients[index - 1];
    setQuantityId(undefined);
    patch(
      "ingredients",
      form.ingredients.filter(({ id }) => id !== lineId),
    );
    requestAnimationFrame(() =>
      document
        .getElementById(`ingredient-${next?.id ?? ingredientEntry.id}`)
        ?.focus(),
    );
  }
  function removeStep(stepId: string) {
    const index = form.steps.findIndex(({ id }) => id === stepId);
    const next = form.steps[index + 1] ?? form.steps[index - 1];
    patch(
      "steps",
      form.steps.filter(({ id }) => id !== stepId),
    );
    requestAnimationFrame(() =>
      document.getElementById(`step-${next?.id ?? stepEntry.id}`)?.focus(),
    );
  }
  function closePaste() {
    const trigger =
      pasting === "ingredients" ? ingredientPasteButton : stepPasteButton;
    setPasting(undefined);
    requestAnimationFrame(() => trigger.current?.focus());
  }

  async function applyIngredientPaste(preview: string, replace: boolean) {
    const current = latest.current;
    const parsed = pastedIngredientLines(preview).map((line) =>
      parseRecipeIngredient(line),
    );
    if (!parsed.length) throw new Error("Indiquez au moins un ingrédient.");
    const invalid = parsed.find(({ problem }) => problem);
    if (invalid) throw new Error(invalid.problem);
    const starter =
      current.ingredients.length === 1 &&
      !current.ingredients[0].ingredientId &&
      !current.ingredients[0].amount.trim();
    const existing = replace || starter ? [] : current.ingredients;
    if (existing.length + parsed.length > 500)
      throw new Error("Une recette peut contenir au maximum 500 ingrédients.");
    const catalog = new Map<string, Ingredient>();
    const proposed = new Map<string, Ingredient>();
    for (const item of parsed) {
      const key = foldName(item.name);
      const known = kitchen.ingredients.find((ingredient) =>
        matchesIngredientName(item.name, ingredient),
      );
      if (known) catalog.set(key, known);
      if (!catalog.has(key) && !proposed.has(key))
        proposed.set(key, {
          id: id(),
          name: item.name[0].toLocaleUpperCase("fr-CA") + item.name.slice(1),
          defaultUnit: pastedIngredientBaseUnit(item.unit),
          conversionRates: [],
          packageAmount: null,
        });
    }
    if (proposed.size) {
      const resolved = await resolvePasteIngredients([...proposed.values()]);
      [...proposed.keys()].forEach((key, index) =>
        catalog.set(key, resolved[index]),
      );
    }
    const added = parsed.map((item): FormLine => ({
      id: id(),
      ingredientId: catalog.get(foldName(item.name))!.id,
      amount: item.amount,
      kind: item.kind,
      unit: item.unit,
    }));
    change({ ...current, ingredients: [...existing, ...added] });
    setPasting(undefined);
    setEditorNotice("Ingrédients importés.");
    requestAnimationFrame(() =>
      document.getElementById(`ingredient-${added[0].id}`)?.focus(),
    );
  }

  function applyStepPaste(preview: string, replace: boolean) {
    const current = latest.current;
    const result = appendPreparationSteps(
      replace ? { ...current, steps: [] } : current,
      preview,
    );
    change(result.form);
    setPasting(undefined);
    setPreparationNotice("Étapes importées.");
    requestAnimationFrame(() =>
      document.getElementById(`step-${result.firstStepId}`)?.focus(),
    );
  }

  return (
    <section ref={editor} className="cookbook cookbook-editor" inert={leaving}>
      <button
        type="button"
        className="text-button back"
        disabled={saving}
        onClick={() => void leave()}
      >
        ← Retour à mes recettes
      </button>
      <div className="cookbook-heading">
        <h1>
          {recipeActions.editing
            ? "Modifier la recette"
            : "Ajouter une recette"}
        </h1>
        <RecipeFavouriteButton
          favourite={form.favourite}
          onToggle={() => patch("favourite", !form.favourite)}
          disabled={saving}
        />
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        noValidate
      >
        <fieldset disabled={saving} className="cookbook-editor-fields">
          <section className="cookbook-form-fields">
            <label>
              Nom de la recette <span className="required">obligatoire</span>
              <input
                autoFocus
                value={form.title}
                maxLength={250}
                aria-invalid={!!errors.title}
                onChange={(event) => patch("title", event.target.value)}
                placeholder="Comment appelez-vous cette recette?"
              />
              <ErrorText>{errors.title}</ErrorText>
            </label>
            <div className="cookbook-field-pair cookbook-recipe-times">
              <label>
                Nombre de portions <span className="required">obligatoire</span>
                <input
                  type="text"
                  inputMode="decimal"
                  maxLength={250}
                  value={form.portions}
                  aria-invalid={!!errors.portions}
                  onChange={(event) => patch("portions", event.target.value)}
                  placeholder="Ex. : 4"
                />
                <ErrorText>{errors.portions}</ErrorText>
              </label>
              {(
                [
                  ["prepMinutes", "Temps de préparation (min)", "Ex. : 15"],
                  ["cookMinutes", "Temps de cuisson (min)", "Ex. : 30"],
                ] as const
              ).map(([field, label, placeholder]) => (
                <label key={field}>
                  {label} <span className="optional">facultatif</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={250}
                    value={form[field]}
                    aria-invalid={!!errors[field]}
                    onChange={(event) => patch(field, event.target.value)}
                    placeholder={placeholder}
                  />
                  <ErrorText>{errors[field]}</ErrorText>
                </label>
              ))}
            </div>
            <label>
              Notes
              <textarea
                rows={1}
                maxLength={MAX_RECIPE_NOTES_LENGTH}
                value={form.notes}
                onChange={(event) => patch("notes", event.target.value)}
                placeholder="Conseils, variantes ou rappels…"
              />
            </label>
          </section>
          <div className="cookbook-columns">
            <section>
              <div className="cookbook-heading cookbook-section-heading">
                <h2>Ingrédients</h2>
                <button
                  ref={ingredientPasteButton}
                  type="button"
                  className="dotted-button"
                  onClick={() => setPasting("ingredients")}
                >
                  Coller des ingrédients
                </button>
              </div>
              <ErrorText>{errors.ingredients}</ErrorText>
              {editorNotice && (
                <p className="cookbook-tip" role="status">
                  {editorNotice}
                </p>
              )}
              {duplicateIds.map((ingredientId) => {
                const lines = form.ingredients.filter(
                  (line) => line.ingredientId === ingredientId,
                );
                const ingredient = kitchen.ingredients.find(
                  (item) => item.id === ingredientId,
                );
                const combined = lines.every((line) => line.kind === "amount")
                  ? combineQuantities(
                      lines.map((line) => ({
                        ...line,
                        amount: parseAmount(line.amount),
                      })),
                      kitchen.preferences.measures,
                      ingredient,
                    )
                  : null;
                return (
                  <div className="notice warning" key={ingredientId}>
                    <p>{ingredient?.name} figure plusieurs fois.</p>
                    {combined && !("error" in combined) ? (
                      <>
                        <p>
                          Quantité regroupée proposée :{" "}
                          {displayNumber(combined.amount)}{" "}
                          {unitLabel(combined.unit, combined.amount)}. La
                          première ligne sera conservée.
                        </p>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() =>
                            patch(
                              "ingredients",
                              form.ingredients.flatMap((line) =>
                                line.ingredientId !== ingredientId
                                  ? [line]
                                  : line.id === lines[0].id
                                    ? [
                                        {
                                          ...line,
                                          amount: String(combined.amount),
                                          unit: combined.unit,
                                        },
                                      ]
                                    : [],
                              ),
                            )
                          }
                        >
                          Regrouper les quantités
                        </button>
                      </>
                    ) : (
                      <p>
                        Les quantités ne peuvent pas être additionnées.
                        Choisissez une quantité ou « Au goût », puis retirez les
                        lignes inutilisées.
                      </p>
                    )}
                  </div>
                );
              })}
              <ol className="cookbook-editor-list">
                {ingredientRows.map((line, index) => {
                  const entry = line.id === ingredientEntry.id;
                  return (
                    <li
                      key={line.id}
                      data-entry={entry || undefined}
                      data-row-id={entry ? undefined : line.id}
                      data-drop-target={dropTarget === line.id}
                    >
                      <span className="cookbook-row-number" aria-hidden="true">
                        {entry ? "+" : index + 1}
                      </span>
                      <div>
                        <RecipeIngredientInput
                          id={`ingredient-${line.id}`}
                          index={index}
                          entry={entry}
                          ingredients={kitchen.ingredients}
                          value={line.ingredientId}
                          invalid={!!errors[`ingredient-${index}`]}
                          onSelect={(ingredientId, created) =>
                            chooseIngredient(line.id, ingredientId, created)
                          }
                          onCreate={(ingredient) =>
                            update(() => ({
                              ingredients: { put: [ingredient] },
                            }))
                          }
                        />
                        <ErrorText>{errors[`ingredient-${index}`]}</ErrorText>
                        <ErrorText>{errors[`amount-${index}`]}</ErrorText>
                      </div>
                      {!entry && (
                        <>
                          <button
                            type="button"
                            id={`amount-${line.id}`}
                            className={`cookbook-quantity${line.kind === "taste" ? " cookbook-qualitative" : ""}`}
                            aria-label={`Quantité de l’ingrédient ${index + 1} : ${recipeQuantityLabel(line)}`}
                            aria-haspopup="dialog"
                            aria-invalid={!!errors[`amount-${index}`]}
                            onClick={() => setQuantityId(line.id)}
                          >
                            {recipeQuantityLabel(line)}
                          </button>
                          <div className="cookbook-row-actions">
                            <button
                              type="button"
                              className="cookbook-remove-row"
                              aria-label={`Supprimer l’ingrédient ${index + 1}`}
                              title="Supprimer l’ingrédient"
                              onClick={() => removeIngredient(line.id)}
                            >
                              ×
                            </button>
                            <RecipeReorderHandle
                              rowId={line.id}
                              index={index}
                              length={form.ingredients.length}
                              noun="l’ingrédient"
                              onPreview={setDropTarget}
                              onMove={(to) =>
                                patch(
                                  "ingredients",
                                  move(form.ingredients, index, to),
                                )
                              }
                            />
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
            <section>
              <div className="cookbook-heading cookbook-section-heading">
                <h2>Préparation</h2>
                <button
                  ref={stepPasteButton}
                  type="button"
                  className="dotted-button"
                  onClick={() => setPasting("steps")}
                >
                  Coller des étapes
                </button>
              </div>
              <ErrorText>{errors.steps}</ErrorText>
              <p role="status" className="cookbook-tip">
                {preparationNotice}
              </p>
              <ol className="cookbook-editor-list cookbook-editor-steps">
                {stepRows.map((step, index) => {
                  const entry = step.id === stepEntry.id;
                  return (
                    <li
                      key={step.id}
                      data-entry={entry || undefined}
                      data-row-id={entry ? undefined : step.id}
                      data-drop-target={dropTarget === step.id}
                    >
                      <span className="cookbook-row-number" aria-hidden="true">
                        {entry ? "+" : index + 1}
                      </span>
                      <div
                        onKeyDown={(event) => {
                          if (
                            event.key === "Enter" &&
                            (event.ctrlKey || event.metaKey)
                          ) {
                            event.preventDefault();
                            document
                              .getElementById(`step-${stepEntry.id}`)
                              ?.focus();
                          }
                        }}
                      >
                        <InstructionEditor
                          compact
                          step={step}
                          index={index}
                          entry={entry}
                          error={errors[`step-${index}`]}
                          onChange={changeStep}
                        />
                      </div>
                      {!entry && (
                        <div className="cookbook-row-actions">
                          <button
                            type="button"
                            className="cookbook-remove-row"
                            aria-label={`Supprimer l’étape ${index + 1}`}
                            title="Supprimer l’étape"
                            onClick={() => removeStep(step.id)}
                          >
                            ×
                          </button>
                          <RecipeReorderHandle
                            rowId={step.id}
                            index={index}
                            length={form.steps.length}
                            noun="l’étape"
                            onPreview={setDropTarget}
                            onMove={(to) =>
                              patch("steps", move(form.steps, index, to))
                            }
                          />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          </div>
          <RecipeActions onHeightChange={onSaveBarHeightChange}>
            <span className="cookbook-draft-status">
              <strong role="status">
                {saving
                  ? "Enregistrement…"
                  : draftState === "saving"
                    ? "Enregistrement du brouillon…"
                    : draftState === "unsaved"
                      ? "Modifications non enregistrées"
                      : draftState === "error"
                        ? "Impossible d’enregistrer le brouillon"
                        : "Brouillon enregistré"}
              </strong>
              <small>
                Revenez à « Mes recettes » pour continuer plus tard.
              </small>
            </span>
            <div className="actions">
              <button
                type="button"
                className="text-button danger"
                onClick={() => setDiscarding(true)}
              >
                Abandonner le brouillon
              </button>
              <button type="submit" className="filled-button">
                Enregistrer la recette
              </button>
            </div>
            <ErrorText>{saveError || draftError}</ErrorText>
            {(saveError || draftError) && (
              <button
                type="button"
                className="text-button"
                onClick={() =>
                  download(
                    "cookd-rescue.json",
                    JSON.stringify(
                      fullBackup({
                        ...kitchen,
                        draft: {
                          form: latest.current,
                          updatedAt: new Date().toISOString(),
                        },
                      }),
                      null,
                      2,
                    ),
                  )
                }
              >
                Télécharger une copie du brouillon (JSON)
              </button>
            )}
          </RecipeActions>
        </fieldset>
      </form>
      {discarding && (
        <Modal
          title="Abandonner le brouillon ?"
          onClose={() => {
            if (!saving) setDiscarding(false);
          }}
          className="cookbook-dialog"
        >
          <p>
            Les modifications en cours seront perdues. Les recettes déjà
            enregistrées resteront intactes.
          </p>
          <div className="actions">
            <button
              type="button"
              className="ghost-button"
              disabled={saving}
              onClick={() => setDiscarding(false)}
            >
              Continuer la rédaction
            </button>
            <button
              type="button"
              className="filled-button"
              disabled={saving}
              onClick={() => void discard()}
            >
              Confirmer l’abandon
            </button>
          </div>
        </Modal>
      )}
      {quantityLine && (
        <QuantityDialog
          title={
            quantityIngredient
              ? "Quantité · " + quantityIngredient.name
              : "Quantité"
          }
          initial={{
            value: quantityLine.amount,
            unit: quantityLine.unit,
            toTaste: quantityLine.kind === "taste",
          }}
          ingredient={quantityIngredient}
          preferences={kitchen.preferences}
          mode="recipe"
          onClose={closeQuantity}
          onSave={async ({ value, quantity, toTaste, ingredient }, advance) => {
            if (ingredient)
              await update(() => ({ ingredients: { put: [ingredient] } }));
            row(quantityLine.id, {
              amount: value,
              unit: quantity.unit,
              kind: toTaste ? "taste" : "amount",
            });
            if (!advance || form.ingredients.length >= recipeRowLimit)
              closeQuantity();
            else {
              setQuantityId(undefined);
              requestAnimationFrame(() =>
                document
                  .getElementById(`ingredient-${ingredientEntry.id}`)
                  ?.focus(),
              );
            }
          }}
        />
      )}
      {pasting && (
        <RecipePasteDialog
          section={pasting}
          ingredients={kitchen.ingredients}
          onClose={closePaste}
          onApply={
            pasting === "ingredients" ? applyIngredientPaste : applyStepPaste
          }
        />
      )}
    </section>
  );
}
