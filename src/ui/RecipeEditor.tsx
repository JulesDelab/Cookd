import { useEffect, useRef, useState } from "react";
import { errorMessage } from "../messages";
import {
  type Kitchen,
  type Ingredient,
  type RecipeForm,
  type Recipe,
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
import { ErrorText, UnitSelect, OrderButtons, move, download } from "./common";
import { fullBackup } from "../domain/backup";
import { captureConversion, combineQuantities } from "../domain/units";
import { cookingStep } from "../domain/instructions";
import { InstructionEditor } from "./Instructions";
import { QuantityDetails } from "./QuantityDetails";
import { appendPreparationSteps } from "../domain/pastedPreparation";
import { PastedPreparation } from "./PastedPreparation";
type Update = (fn: (k: Kitchen) => Kitchen | void) => Promise<void>;
export function RecipeEditor({
  initial,
  kitchen,
  update,
  onClose,
  flush,
  pending,
}: {
  initial: RecipeForm;
  kitchen: Kitchen;
  update: Update;
  onClose: (message: string) => void;
  flush: () => Promise<void>;
  pending: number;
}) {
  const [form, setForm] = useState(initial),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [saveError, setSaveError] = useState(""),
    [saving, setSaving] = useState(false),
    [pasting, setPasting] = useState(false),
    [pasteNotice, setPasteNotice] = useState(""),
    [editorNotice, setEditorNotice] = useState(""),
    [draftStatus, setDraftStatus] = useState(
      "Brouillon récupéré sur cet appareil",
    );
  const latest = useRef(form),
    pasteButton = useRef<HTMLButtonElement>(null),
    dirty = useRef(false),
    serial = useRef(0);
  function change(next: RecipeForm) {
    if (Object.keys(errors).length) {
      setErrors({});
      setSaveError("");
    }
    setForm(next);
    latest.current = next;
    dirty.current = true;
    const n = ++serial.current;
    setDraftStatus("Enregistrement du brouillon…");
    void update((k) => {
      k.draft = { form: next, updatedAt: new Date().toISOString() };
    })
      .then(() => {
        if (serial.current === n)
          setDraftStatus("Brouillon enregistré sur cet appareil");
      })
      .catch((e) => {
        setDraftStatus("Impossible d’enregistrer le brouillon");
        setSaveError(errorMessage(e));
      });
  }
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (dirty.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, []);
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
    const next = { id: id(), kind: "text" as const, text: "" };
    patch("steps", [...form.steps, next]);
    requestAnimationFrame(() =>
      document.getElementById(`step-${next.id}`)?.focus(),
    );
  }
  function chooseIngredient(
    index: number,
    ingredientId: string,
    created?: Ingredient,
  ) {
    const duplicate = form.ingredients.find(
      (l, n) => n !== index && l.ingredientId === ingredientId,
    );
    if (duplicate) {
      if (
        !form.ingredients[index].ingredientId &&
        !form.ingredients[index].amount.trim()
      )
        patch(
          "ingredients",
          form.ingredients.filter((_, n) => n !== index),
        );
      setEditorNotice(
        "Cet ingrédient est déjà présent. Modifiez sa quantité dans la ligne existante.",
      );
      requestAnimationFrame(() =>
        document.getElementById(`amount-${duplicate.id}`)?.focus(),
      );
      return;
    }
    row(index, {
      ingredientId,
      conversionSnapshot: captureConversion(
        form.ingredients[index].unit,
        created || kitchen.ingredients.find((i) => i.id === ingredientId),
        kitchen.preferences.measures,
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
  async function save(status: Recipe["status"]) {
    const r = formToRecipe(latest.current, status);
    const found =
      status === "ready" ? recipeErrors(r, kitchen.ingredients) : {};
    setErrors(found);
    if (Object.keys(found).length) {
      setSaveError(
        "Vérifiez les champs indiqués. Vous pouvez quand même enregistrer un brouillon incomplet.",
      );
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
      return;
    }
    setSaving(true);
    setSaveError("");
    try {
      await update((k) => {
        k.recipes = k.recipes.filter((v) => v.id !== r.id).concat(r);
        k.draft = null;
        k.checked = [];
        if (status === "draft")
          k.selection = k.selection.filter((s) => s.recipeId !== r.id);
      });
      dirty.current = false;
      onClose(
        status === "ready"
          ? "Recette enregistrée sur cet appareil."
          : "Brouillon enregistré sur cet appareil. Complétez-le avant de planifier vos repas.",
      );
    } catch (e) {
      setSaveError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }
  async function leave() {
    try {
      await flush();
      dirty.current = false;
      onClose("Votre brouillon en cours est conservé sur cet appareil.");
    } catch (e) {
      setSaveError(errorMessage(e));
    }
  }
  return (
    <section className="editor">
      <div className="page-heading">
        <div>
          <span className="eyebrow">VOTRE RECETTE, DANS VOS MOTS</span>
          <h1>
            {kitchen.recipes.some((r) => r.id === form.id)
              ? "Modifier la recette"
              : "Votre prochaine recette préférée."}
          </h1>
          <p>
            Notez ce que vous savez. Vous pourrez compléter le reste plus tard.
          </p>
        </div>
        <button className="secondary" onClick={() => void leave()}>
          ← Mes recettes
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save("ready");
        }}
        noValidate
      >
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
                inputMode="decimal"
                min="0"
                max="1000000000"
                maxLength={250}
                step="any"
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
                Réutilisez les mêmes ingrédients pour que les quantités
                s’additionnent dans votre liste d’épicerie.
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
                )
              : null;
            return (
              <div className="notice warning" key={ingredientId}>
                <p>
                  {kitchen.ingredients.find((i) => i.id === ingredientId)?.name}{" "}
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
                                      conversionSnapshot: null,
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
                    explicitement une quantité ou « Au goût », puis retirez les
                    lignes inutilisées. Le brouillon reste disponible.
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
                onChange={(ingredientId, created) =>
                  chooseIngredient(n, ingredientId, created)
                }
                onCreate={(i) =>
                  update((k) => {
                    k.ingredients.push(i);
                  })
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
                        inputMode="decimal"
                        min="0"
                        max="1000000000"
                        step="any"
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
                          conversionSnapshot: captureConversion(
                            unit,
                            kitchen.ingredients.find(
                              (i) => i.id === l.ingredientId,
                            ),
                            kitchen.preferences.measures,
                          ),
                        })
                      }
                    />
                  </>
                )}
              </div>
              {l.kind === "amount" && (
                <QuantityDetails
                  kitchen={kitchen}
                  ingredientId={l.ingredientId}
                  quantity={{ ...l, amount: parseAmount(l.amount) }}
                  onApply={(conversionSnapshot) =>
                    row(n, { conversionSnapshot })
                  }
                />
              )}
              <ErrorText>{errors[`amount-${n}`]}</ErrorText>
              {["cup", "tbsp", "tsp"].includes(l.unit) &&
                l.kind === "amount" && (
                  <p className="small muted">
                    Définissez cette mesure dans Ma cuisine avant de calculer
                    une liste d’épicerie.
                  </p>
                )}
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
              <p>Une étape claire à la fois.</p>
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
                  temperatureUnit={kitchen.preferences.temperatureDisplay}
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
              <label className="check-label">
                <input
                  type="radio"
                  name="card-instruction"
                  aria-label={`Afficher l’étape ${n + 1} sur la carte`}
                  checked={form.cardInstructionStepId === s.id}
                  onChange={() => patch("cardInstructionStepId", s.id)}
                />
                Afficher cette étape sur la carte
              </label>
              <OrderButtons
                index={n}
                length={form.steps.length}
                noun="step"
                onMove={(to) => patch("steps", move(form.steps, n, to))}
                onRemove={() => {
                  change({
                    ...form,
                    steps: form.steps.filter((v) => v.id !== s.id),
                    cardInstructionStepId:
                      form.cardInstructionStepId === s.id
                        ? null
                        : form.cardInstructionStepId,
                  });
                  if (form.cardInstructionStepId === s.id)
                    setEditorNotice(
                      "L’étape choisie pour la carte a été retirée. Aucune autre instruction n’a été choisie.",
                    );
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
          <button
            type="button"
            className="add-row"
            disabled={form.steps.length >= 500}
            onClick={() => {
              const next = cookingStep(kitchen.preferences.temperatureDisplay);
              patch("steps", [...form.steps, next]);
              if (next.kind === "structured") {
                const field = next.parts.find((p) => p.type === "duration");
                requestAnimationFrame(() =>
                  document.getElementById(`part-${field?.id}`)?.focus(),
                );
              }
            }}
          >
            + Ajouter une instruction de cuisson
          </button>
          <label className="check-label">
            <input
              type="radio"
              name="card-instruction"
              checked={form.cardInstructionStepId === null}
              onChange={() => patch("cardInstructionStepId", null)}
            />
            Aucune instruction sur la carte
          </label>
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
            Mots-clés <span className="optional">séparés par des virgules</span>
            <input
              maxLength={2000}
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
                : pending
                  ? "Enregistrement du brouillon…"
                  : draftStatus}
            </strong>
            <small>
              Complétez les brouillons avant de les ajouter aux repas.
            </small>
          </div>
          <div className="actions">
            <button
              type="button"
              className="secondary"
              disabled={saving}
              onClick={() => void save("draft")}
            >
              Garder en brouillon
            </button>
            <button type="submit" className="primary" disabled={saving}>
              Enregistrer la recette
            </button>
          </div>
          <ErrorText>{saveError}</ErrorText>
          {saveError && (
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
      </form>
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
