import type { Update } from "../storage/changes";
import type { AutosaveState } from "../storage/autosave";
import { useRef, useState } from "react";
import { errorMessage } from "../messages";
import {
  type Kitchen,
  type Ingredient,
  type RecipeForm,
  type FormLine,
  newLine,
  id,
  formToRecipe,
  recipeErrors,
  parseAmount,
  displayNumber,
  unitLabel,
} from "../domain/model";
import { IngredientPicker } from "./IngredientPicker";
import {
  ErrorText,
  UnitSelect,
  OrderButtons,
  move,
  download,
  Modal,
} from "./common";
import { fullBackup } from "../domain/backup";
import { combineQuantities } from "../domain/units";
import { InstructionEditor } from "./Instructions";
import { QuantityDetails } from "./QuantityDetails";
import { appendPreparationSteps } from "../domain/pastedPreparation";
import { PastedPreparation } from "./PastedPreparation";
import {
  parseSavedForm,
  rawTagsLimit,
  recipeDraftSchema,
} from "../cloud/schema";
export function RecipeEditor({
  initial,
  kitchen,
  update,
  onClose,
  flush,
  scheduleDraft,
  cancelDraft,
  failDraft,
  draftSaved,
  draftState,
  draftError,
  cloud,
}: {
  initial: RecipeForm;
  kitchen: Kitchen;
  update: Update;
  onClose: (message: string) => void;
  flush: () => Promise<void>;
  scheduleDraft: (form: RecipeForm) => void;
  cancelDraft: () => Promise<void>;
  failDraft: (form: RecipeForm, failure: unknown) => void;
  draftSaved: () => void;
  draftState: AutosaveState;
  draftError: string;
  cloud?: {
    editing: boolean;
    save: (form: RecipeForm) => Promise<void>;
    discard: () => Promise<void>;
  };
}) {
  const [form, setForm] = useState(initial),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [saveError, setSaveError] = useState(""),
    [saving, setSaving] = useState(false),
    [discarding, setDiscarding] = useState(false),
    [pasting, setPasting] = useState(false),
    [pasteNotice, setPasteNotice] = useState(""),
    [editorNotice, setEditorNotice] = useState("");
  const latest = useRef(form),
    pasteButton = useRef<HTMLButtonElement>(null);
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
  const row = (index: number, changes: Partial<FormLine>) =>
    patch(
      "ingredients",
      form.ingredients.map((l, i) => (i === index ? { ...l, ...changes } : l)),
    );
  function addIngredient() {
    if (form.ingredients.length >= 500) return;
    const next = newLine();
    patch("ingredients", [...form.ingredients, next]);
    requestAnimationFrame(() =>
      document.getElementById(`ingredient-${next.id}`)?.focus(),
    );
  }
  function addStep() {
    if (form.steps.length >= 500) return;
    const next = { id: id(), text: "" };
    patch("steps", [...form.steps, next]);
    requestAnimationFrame(() =>
      document.getElementById(`step-${next.id}`)?.focus(),
    );
  }
  function chooseIngredient(
    lineId: string,
    ingredientId: string,
    created?: Ingredient,
  ) {
    const current = latest.current;
    const index = current.ingredients.findIndex((line) => line.id === lineId);
    if (index < 0) return;
    const duplicate = current.ingredients.find(
      (l, n) => n !== index && l.ingredientId === ingredientId,
    );
    if (duplicate) {
      if (
        !current.ingredients[index].ingredientId &&
        !current.ingredients[index].amount.trim()
      )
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
    const line = current.ingredients[index];
    const unit =
      ingredientId !== line.ingredientId &&
      !line.amount.trim() &&
      ingredient?.defaultUnit
        ? ingredient.defaultUnit
        : line.unit;
    change({
      ...current,
      ingredients: current.ingredients.map((line, n) =>
        n === index ? { ...line, ingredientId, unit } : line,
      ),
    });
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
        document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
      return;
    }
    if (cloud) {
      const raw = recipeDraftSchema.safeParse({
        form: latest.current,
        base: null,
      });
      const parsed = raw.success ? parseSavedForm(raw.data.form) : raw;
      if (!parsed.success) {
        const invalidTags = parsed.error.issues.some(
          ({ path }) => path[0] === "tags" || path[1] === "tags",
        );
        setSaveError(
          invalidTags
            ? "Utilisez au plus 100 mots-clés de 250 caractères chacun."
            : "Vérifiez le contenu et les limites du formulaire.",
        );
        return;
      }
    }
    setSaving(true);
    setSaveError("");
    try {
      await cancelDraft();
      if (cloud) await cloud.save(latest.current);
      else
        await update((k) => ({
          recipes: {
            put: [r],
            order: k.recipes
              .filter((v) => v.id !== r.id)
              .map((v) => v.id)
              .concat(r.id),
          },
          draft: null,
        }));
      draftSaved();
      onClose(
        cloud
          ? "Recette enregistrée."
          : "Recette enregistrée sur cet appareil.",
      );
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
      await cancelDraft();
      if (cloud) await cloud.discard();
      else await update(() => ({ draft: null }));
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
      onClose(
        cloud
          ? "Votre brouillon est enregistré."
          : "Votre brouillon en cours est conservé sur cet appareil.",
      );
    } catch (e) {
      setSaveError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="editor">
      <div className="page-heading">
        <div>
          <span className="eyebrow">VOTRE RECETTE, DANS VOS MOTS</span>
          <h1>
            {(cloud?.editing ?? kitchen.recipes.some((r) => r.id === form.id))
              ? "Modifier la recette"
              : "Votre prochaine recette préférée."}
          </h1>
          <p>
            Notez ce que vous savez. Vous pourrez compléter le reste plus tard.
          </p>
        </div>
        <button
          className="secondary"
          disabled={saving}
          onClick={() => void leave()}
        >
          ← Mes recettes
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        noValidate
      >
        <fieldset disabled={saving} style={{ display: "contents" }}>
          <section className="paper form-stack">
            <h2>L’essentiel</h2>
            <label>
              Nom de la recette <span className="required">obligatoire</span>
              <input
                autoFocus
                value={form.title}
                maxLength={250}
                aria-invalid={!!errors.title}
                onChange={(e) => patch("title", e.target.value)}
                placeholder="Comment appelez-vous cette recette?"
              />
            </label>
            <ErrorText>{errors.title}</ErrorText>
            <div className="two-fields">
              <label>
                Nombre de portions <span className="required">obligatoire</span>
                <input
                  type="text"
                  maxLength={250}
                  value={form.portions}
                  aria-invalid={!!errors.portions}
                  onChange={(e) => patch("portions", e.target.value)}
                  placeholder="Ex. : 4"
                />
                <ErrorText>{errors.portions}</ErrorText>
              </label>
              <label className="check-label favourite-field">
                <input
                  type="checkbox"
                  checked={form.favourite}
                  onChange={(e) => patch("favourite", e.target.checked)}
                />
                Ajouter aux favoris
              </label>
            </div>
            <label>
              Description <span className="optional">facultative</span>
              <textarea
                rows={2}
                maxLength={20000}
                value={form.description}
                onChange={(e) => patch("description", e.target.value)}
                placeholder="Son histoire ou ce qui la rend si bonne."
              />
            </label>
          </section>
          <section className="paper form-stack">
            <div className="section-head">
              <div>
                <h2>Ingrédients</h2>
                <p>
                  {cloud
                    ? "Réutilisez les ingrédients de votre cuisine. "
                    : "Réutilisez les mêmes ingrédients pour additionner les quantités dans votre liste. "}
                  Exemples de quantités : 0,5, 1/2, ½ ou 1 1/2.
                </p>
              </div>
              <span className="step-badge">01</span>
            </div>
            <ErrorText>{errors.ingredients}</ErrorText>
            {editorNotice && (
              <p className="notice" role="status">
                {editorNotice}
              </p>
            )}
            {duplicateIds.map((ingredientId) => {
              const lines = form.ingredients.filter(
                (l) => l.ingredientId === ingredientId,
              );
              const combined = lines.every((l) => l.kind === "amount")
                ? combineQuantities(
                    lines.map((l) => ({ ...l, amount: parseAmount(l.amount) })),
                    kitchen.preferences.measures,
                    kitchen.ingredients.find((i) => i.id === ingredientId),
                  )
                : null;
              return (
                <div className="notice warning" key={ingredientId}>
                  <p>
                    {
                      kitchen.ingredients.find((i) => i.id === ingredientId)
                        ?.name
                    }{" "}
                    figure plusieurs fois.
                  </p>
                  {combined && !("error" in combined) ? (
                    <>
                      <p>
                        Quantité regroupée proposée :{" "}
                        {displayNumber(combined.amount)}{" "}
                        {unitLabel(combined.unit)}. La première ligne sera
                        conservée.
                      </p>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() =>
                          patch(
                            "ingredients",
                            form.ingredients.flatMap((l) =>
                              l.ingredientId !== ingredientId
                                ? [l]
                                : l.id === lines[0].id
                                  ? [
                                      {
                                        ...l,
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
                      Les quantités ne peuvent pas être additionnées. Choisissez
                      explicitement une quantité ou « Au goût », puis retirez
                      les lignes inutilisées. Le brouillon reste disponible.
                    </p>
                  )}
                </div>
              );
            })}
            {form.ingredients.map((l, n) => (
              <div className="entry-row" key={l.id}>
                <IngredientPicker
                  buttonId={`ingredient-${l.id}`}
                  index={n}
                  ingredients={kitchen.ingredients}
                  value={l.ingredientId}
                  showTemplates={!!cloud}
                  onChange={(ingredientId, created) =>
                    chooseIngredient(l.id, ingredientId, created)
                  }
                  onCreate={(i) =>
                    update(() => ({ ingredients: { put: [i] } }))
                  }
                />
                <ErrorText>{errors[`ingredient-${n}`]}</ErrorText>
                <div className="quantity-row">
                  <label>
                    Type de quantité
                    <select
                      aria-label={`Type de quantité de l’ingrédient ${n + 1}`}
                      value={l.kind}
                      onChange={(e) =>
                        row(n, { kind: e.target.value as "amount" | "taste" })
                      }
                    >
                      <option value="amount">Quantité mesurée</option>
                      <option value="taste">Au goût</option>
                    </select>
                  </label>
                  {l.kind === "amount" && (
                    <>
                      <label>
                        Quantité
                        <input
                          id={`amount-${l.id}`}
                          aria-label={`Quantité de l’ingrédient ${n + 1}`}
                          type="text"
                          maxLength={250}
                          value={l.amount}
                          aria-invalid={!!errors[`amount-${n}`]}
                          onChange={(e) => row(n, { amount: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              addIngredient();
                            }
                          }}
                        />
                      </label>
                      <UnitSelect
                        label={`Unité de l’ingrédient ${n + 1}`}
                        value={l.unit}
                        onChange={(unit) =>
                          row(n, {
                            unit,
                          })
                        }
                      />
                    </>
                  )}
                </div>
                {l.kind === "amount" && (
                  <QuantityDetails
                    update={update}
                    kitchen={kitchen}
                    ingredientId={l.ingredientId}
                    quantity={{ ...l, amount: parseAmount(l.amount) }}
                  />
                )}
                <ErrorText>{errors[`amount-${n}`]}</ErrorText>
                <OrderButtons
                  index={n}
                  length={form.ingredients.length}
                  noun="ingredient"
                  onMove={(to) =>
                    patch("ingredients", move(form.ingredients, n, to))
                  }
                  onRemove={() =>
                    patch(
                      "ingredients",
                      form.ingredients.filter((_, i) => i !== n),
                    )
                  }
                />
              </div>
            ))}
            <button
              type="button"
              className="add-row"
              disabled={form.ingredients.length >= 500}
              onClick={addIngredient}
            >
              + Ajouter un ingrédient
            </button>
          </section>
          <section className="paper form-stack">
            <div className="section-head">
              <div>
                <h2>Préparation</h2>
                <p>
                  Une étape claire à la fois. La durée et la température sont
                  reconnues automatiquement dans le texte (ex. : 20 min à 180 °C
                  ou 350 °F). À la lecture, les températures suivent vos
                  réglages d’unité et d’arrondi. Le texte saisi reste conservé.
                  Une recette qui mélange °C et °F garde ses températures telles
                  qu’elles sont écrites. Chaque étape peut contenir jusqu’à 20
                  000 caractères.
                </p>
              </div>
              <span className="step-badge">02</span>
            </div>
            <ErrorText>{errors.steps}</ErrorText>
            <div className="actions">
              <button
                ref={pasteButton}
                type="button"
                className="secondary"
                disabled={saving}
                onClick={() => setPasting(true)}
              >
                Coller des étapes
              </button>
            </div>
            <p role="status" className="small muted">
              {pasteNotice}
            </p>
            {form.steps.map((s, n) => (
              <div className="entry-row" key={s.id}>
                <div
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      addStep();
                    }
                  }}
                >
                  <InstructionEditor
                    step={s}
                    index={n}
                    error={errors[`step-${n}`]}
                    onChange={(next) =>
                      patch(
                        "steps",
                        form.steps.map((v) => (v.id === s.id ? next : v)),
                      )
                    }
                  />
                </div>
                <OrderButtons
                  index={n}
                  length={form.steps.length}
                  noun="step"
                  onMove={(to) => patch("steps", move(form.steps, n, to))}
                  onRemove={() => {
                    change({
                      ...form,
                      steps: form.steps.filter((v) => v.id !== s.id),
                    });
                  }}
                />
              </div>
            ))}
            <button
              type="button"
              className="add-row"
              disabled={form.steps.length >= 500}
              onClick={addStep}
            >
              + Ajouter une étape
            </button>
          </section>
          <section className="paper form-stack">
            <h2>
              Les petits détails <span className="optional">facultatifs</span>
            </h2>
            <label>
              Notes
              <textarea
                maxLength={20000}
                value={form.notes}
                onChange={(e) => patch("notes", e.target.value)}
                rows={3}
              />
            </label>
            <label>
              Mots-clés{" "}
              <span className="optional">séparés par des virgules</span>
              <input
                maxLength={cloud ? rawTagsLimit : 2000}
                value={form.tags}
                onChange={(e) => patch("tags", e.target.value)}
                placeholder="Soir de semaine, recette familiale"
              />
            </label>
            <label>
              Source ou auteur
              <input
                maxLength={20000}
                value={form.source}
                onChange={(e) => patch("source", e.target.value)}
                placeholder="Un livre, une personne ou le lien d’origine"
              />
            </label>
          </section>
          <div className="save-bar">
            <div>
              <strong role="status">
                {saving
                  ? "Enregistrement de la recette…"
                  : draftState === "saving"
                    ? "Enregistrement du brouillon…"
                    : draftState === "unsaved"
                      ? "Modifications non enregistrées"
                      : draftState === "error"
                        ? "Impossible d’enregistrer le brouillon"
                        : cloud
                          ? "Brouillon enregistré"
                          : "Brouillon enregistré sur cet appareil"}
              </strong>
              <small>
                Revenez à « Mes recettes » pour continuer plus tard.
              </small>
            </div>
            <div className="actions">
              <button
                type="button"
                className="text-button danger"
                disabled={saving}
                onClick={() => setDiscarding(true)}
              >
                Abandonner le brouillon
              </button>
              <button type="submit" className="primary" disabled={saving}>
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
                Exporter la cuisine avec ce brouillon
              </button>
            )}
          </div>
        </fieldset>
      </form>
      {discarding && (
        <Modal
          title="Abandonner le brouillon ?"
          onClose={() => setDiscarding(false)}
        >
          <p>
            Les modifications en cours seront perdues. Les recettes déjà
            enregistrées resteront intactes.
          </p>
          <div className="actions">
            <button
              className="secondary"
              disabled={saving}
              onClick={() => setDiscarding(false)}
            >
              Continuer la rédaction
            </button>
            <button
              className="danger-button"
              disabled={saving}
              onClick={() => void discard()}
            >
              Confirmer l’abandon
            </button>
          </div>
        </Modal>
      )}
      {pasting && (
        <PastedPreparation
          onClose={() => {
            setPasting(false);
            requestAnimationFrame(() => pasteButton.current?.focus());
          }}
          onApply={(preview) => {
            const result = appendPreparationSteps(latest.current, preview);
            change(result.form);
            setPasteNotice(
              `${result.count} ${result.count === 1 ? "étape ajoutée" : "étapes ajoutées"}. Vérifiez les instructions avant d’enregistrer la recette.`,
            );
            setPasting(false);
            requestAnimationFrame(() =>
              document.getElementById(`step-${result.firstStepId}`)?.focus(),
            );
          }}
        />
      )}
    </section>
  );
}
