import { useState } from "react";
import {
  type Kitchen,
  type Recipe,
  type RecipeForm,
  copyRecipe,
  type TemperatureDisplay,
  label,
  displayNumber,
  unitLabel,
  recipeToForm,
} from "../domain/model";
import { normalizeName, names } from "../domain/ingredients";
import { recipeBackup } from "../domain/backup";
import { Modal, download } from "./common";
import { SessionControls } from "./SessionControls";
import { InstructionView, CardInstruction } from "./Instructions";
export function Library({
  kitchen,
  onEdit,
  onAdd,
  onResume,
  update,
  initialRecipe = null,
}: {
  kitchen: Kitchen;
  onEdit: (form: RecipeForm) => void;
  onAdd: () => void;
  onResume: () => void;
  update: (fn: (k: Kitchen) => void) => Promise<void>;
  initialRecipe?: string | null;
}) {
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState("all"),
    [selected, setSelected] = useState<string | null>(initialRecipe),
    [deleting, setDeleting] = useState<Recipe | null>(null);
  const detail = kitchen.recipes.find((r) => r.id === selected),
    q = normalizeName(query);
  const recipes = kitchen.recipes
    .filter(
      (r) =>
        (filter !== "favourites" || r.favourite) &&
        (filter !== "drafts" || r.status === "draft") &&
        (filter !== "ready" || r.status === "ready") &&
        normalizeName(
          [
            r.title,
            r.description,
            ...r.tags,
            ...r.ingredients.flatMap((l) => {
              const i = kitchen.ingredients.find(
                (i) => i.id === l.ingredientId,
              );
              return i ? names(i) : [];
            }),
          ].join(" "),
        ).includes(q),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  async function duplicate(r: Recipe) {
    const copy = {
      ...copyRecipe(r),
      title: `${r.title || "Recette sans nom"} (copie)`.slice(0, 250),
      updatedAt: new Date().toISOString(),
    };
    try {
      await update((k) => {
        k.recipes.push(copy);
      });
      setSelected(copy.id);
    } catch {
      /* Global storage error remains visible. */
    }
  }
  if (detail)
    return (
      <>
        <button className="text-button back" onClick={() => setSelected(null)}>
          ← Toutes les recettes
        </button>
        <div className="page-heading">
          <div>
            <span className="eyebrow">
              {detail.status === "draft"
                ? "BROUILLON · À COMPLÉTER"
                : "DE VOTRE LIVRE DE RECETTES"}
            </span>
            <h1>{detail.title || "Brouillon sans nom"}</h1>
            <p>
              {detail.portions
                ? `${displayNumber(detail.portions)} portions`
                : "Portions non précisées"}
              {detail.tags.length ? ` · ${detail.tags.join(" · ")}` : ""}
            </p>
          </div>
          <div className="actions">
            <button
              className="secondary"
              aria-label={
                detail.favourite ? "Retirer des favoris" : "Ajouter aux favoris"
              }
              onClick={() =>
                void update((k) => {
                  const r = k.recipes.find((r) => r.id === detail.id)!;
                  r.favourite = !r.favourite;
                }).catch(() => {})
              }
            >
              {detail.favourite
                ? "♥ Dans les favoris"
                : "♡ Ajouter aux favoris"}
            </button>
            <button
              className="primary"
              onClick={() => onEdit(recipeToForm(detail))}
            >
              Modifier la recette
            </button>
          </div>
        </div>
        {detail.description && (
          <p className="recipe-intro">{detail.description}</p>
        )}
        <div className="detail-grid">
          <section className="paper">
            <h2>Ingrédients</h2>
            {detail.status === "ready" ? (
              <SessionControls
                key={detail.id}
                recipe={detail}
                kitchen={kitchen}
                update={update}
                showIngredients
              />
            ) : detail.ingredients.length ? (
              <ul className="ingredient-list">
                {detail.ingredients.map((l) => (
                  <li key={l.id}>
                    <span>
                      {kitchen.ingredients.find((i) => i.id === l.ingredientId)
                        ? label(
                            kitchen.ingredients.find(
                              (i) => i.id === l.ingredientId,
                            )!,
                          )
                        : "Ingrédient non choisi"}
                    </span>
                    <strong>
                      {l.kind === "taste"
                        ? "Au goût"
                        : l.amount === null
                          ? "Quantité non précisée"
                          : `${displayNumber(l.amount)} ${unitLabel(l.unit, l.amount)}`}
                    </strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Aucun ingrédient ajouté pour le moment.</p>
            )}
          </section>
          <section className="paper">
            <h2>Préparation</h2>
            <label className="temperature-display">
              Afficher les températures
              <select
                value={kitchen.preferences.temperatureDisplay}
                onChange={(e) => {
                  const display = e.target.value as TemperatureDisplay;
                  void update((k) => {
                    k.preferences.temperatureDisplay = display;
                  }).catch(() => {});
                }}
              >
                <option value="entered">Dans l’unité saisie</option>
                <option value="C">En °C</option>
                <option value="F">En °F</option>
              </select>
              <span className="small muted">
                La conversion d’affichage conserve toujours la valeur et l’unité
                saisies.
              </span>
            </label>
            {detail.steps.length ? (
              <ol className="steps-list">
                {detail.steps.map((s) => (
                  <li key={s.id}>
                    <InstructionView
                      step={s}
                      display={kitchen.preferences.temperatureDisplay}
                    />
                  </li>
                ))}
              </ol>
            ) : (
              <p className="muted">Aucune étape ajoutée pour le moment.</p>
            )}
            {detail.notes && (
              <>
                <h3>Notes</h3>
                <p className="preserve">{detail.notes}</p>
              </>
            )}
            {detail.source && (
              <>
                <h3>Source ou auteur</h3>
                <p className="preserve">{detail.source}</p>
              </>
            )}
          </section>
        </div>
        <div className="actions detail-actions">
          <button className="secondary" onClick={() => void duplicate(detail)}>
            Dupliquer la recette
          </button>
          <button
            className="secondary"
            onClick={() =>
              download(
                "cookd-recipe.json",
                JSON.stringify(recipeBackup(kitchen, detail), null, 2),
              )
            }
          >
            Exporter la recette ↓
          </button>
          <button
            className="text-button danger"
            onClick={() => setDeleting(detail)}
          >
            Supprimer la recette
          </button>
        </div>
        {deleting && (
          <Modal
            title="Supprimer cette recette?"
            onClose={() => setDeleting(null)}
          >
            <p>
              La recette « {deleting.title || "Brouillon sans nom"} » sera
              retirée de votre collection et des repas planifiés, y compris ses
              modifications en cours. Vos ingrédients et provisions seront
              conservés. Exportez d’abord la recette si vous souhaitez en garder
              une copie.
            </p>
            <div className="actions">
              <button className="secondary" onClick={() => setDeleting(null)}>
                Conserver la recette
              </button>
              <button
                className="danger-button"
                onClick={() =>
                  void update((k) => {
                    k.recipes = k.recipes.filter((r) => r.id !== deleting.id);
                    k.selection = k.selection.filter(
                      (s) => s.recipeId !== deleting.id,
                    );
                    if (k.draft?.form.id === deleting.id) k.draft = null;
                    k.checked = [];
                  })
                    .then(() => {
                      setDeleting(null);
                      setSelected(null);
                    })
                    .catch(() => {})
                }
              >
                Supprimer la recette
              </button>
            </div>
          </Modal>
        )}
      </>
    );
  return (
    <>
      <div className="page-heading library-heading">
        <div>
          <span className="eyebrow">BIEN MANGER, À VOTRE FAÇON.</span>
          <h1>
            Vos recettes.
            <br />
            <em>À votre image.</em>
          </h1>
          <p>Un endroit pour les recettes que vous aimez cuisiner.</p>
        </div>
        <button className="primary" onClick={onAdd}>
          + Ajouter une recette
        </button>
      </div>
      {kitchen.draft && (
        <div className="draft-banner">
          <div>
            <strong>Reprenez là où vous en étiez.</strong>
            <p>
              {kitchen.draft.form.title || "Votre recette en cours"} · brouillon
              enregistré sur cet appareil
            </p>
          </div>
          <button className="secondary" onClick={onResume}>
            Reprendre le brouillon →
          </button>
        </div>
      )}
      {kitchen.recipes.length === 0 ? (
        <div className="empty-library">
          <div className="book-art" aria-hidden="true">
            <span>✳</span>
            <div></div>
            <div></div>
            <div></div>
          </div>
          <span className="eyebrow">UNE PLACE POUR VOS COUPS DE CŒUR</span>
          <h2>
            Une page blanche.
            <br />
            De bons repas à venir.
          </h2>
          <p>
            Commencez par une recette que vous aimez déjà.
            <br />
            Ajoutez vos ingrédients et vos étapes, dans vos mots.
          </p>
          <button className="primary" onClick={onAdd}>
            + Ajouter votre première recette
          </button>
          <small>
            Vos recettes, tout simplement. Enregistrées sur cet appareil.
          </small>
        </div>
      ) : (
        <>
          <div className="library-tools">
            <label className="search-label">
              <span className="sr-only">Rechercher une recette</span>
              <input
                type="search"
                placeholder="Recette, mot-clé ou ingrédient…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div
              className="filters"
              role="group"
              aria-label="Filtres de recettes"
            >
              {[
                ["all", "Toutes"],
                ["favourites", "Favoris"],
                ["ready", "Complètes"],
                ["drafts", "Brouillons"],
              ].map(([key, text]) => (
                <button
                  key={key}
                  className={filter === key ? "active" : ""}
                  aria-pressed={filter === key}
                  onClick={() => setFilter(key)}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
          <div className="recipe-grid">
            {recipes.map((r) => (
              <button
                className="recipe-card"
                key={r.id}
                onClick={() => setSelected(r.id)}
              >
                <span className="card-top">
                  {r.status === "draft" ? "BROUILLON" : "VOTRE RECETTE"}
                  <span>{r.favourite ? "♥" : "↗"}</span>
                </span>
                <h2>{r.title || "Brouillon sans nom"}</h2>
                <p>{r.description || "Une recette de votre cuisine."}</p>
                <small>
                  {r.portions
                    ? `${displayNumber(r.portions)} portions`
                    : "Portions non précisées"}{" "}
                  · {r.ingredients.length} ingrédient
                  {r.ingredients.length > 1 ? "s" : ""}
                </small>
                <CardInstruction
                  steps={r.steps}
                  selected={r.cardInstructionStepId}
                  display={kitchen.preferences.temperatureDisplay}
                />
                {r.tags.length > 0 && (
                  <div className="tags">{r.tags.slice(0, 3).join(" · ")}</div>
                )}
              </button>
            ))}
          </div>
          {!recipes.length && (
            <div className="empty">
              <h2>Aucune recette trouvée.</h2>
              <p>Essayez un autre nom, mot-clé ou filtre.</p>
            </div>
          )}
        </>
      )}
    </>
  );
}
