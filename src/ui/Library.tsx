import type { Update } from "../storage/changes";
import { RecipeInformation } from "./RecipeInformation";
import { useMemo, useState } from "react";
import type { createRecipeInformationCache } from "../domain/recipeInformation";
import {
  type Kitchen,
  type Recipe,
  type RecipeForm,
  type ScalingForm,
  copyRecipe,
  label,
  recipeToForm,
} from "../domain/model";
import { normalizeName, names } from "../domain/ingredients";
import { recipeBackup, recipeFilename } from "../domain/backup";
import { Modal, download } from "./common";
import { SessionControls } from "./SessionControls";
import { InstructionView } from "./Instructions";
import { quantityText } from "../domain/display";
import { recipeIngredientReferences } from "../domain/ingredientMentions";
import { canConvertPreparationTemperatures } from "../domain/temperatures";
export function Library({
  kitchen,
  informationForRecipes,
  onEdit,
  onAdd,
  onResume,
  update,
  initialRecipe = null,
}: {
  kitchen: Kitchen;
  informationForRecipes: ReturnType<typeof createRecipeInformationCache>;
  onEdit: (form: RecipeForm) => void;
  onAdd: () => void;
  onResume: () => void;
  update: Update;
  initialRecipe?: string | null;
}) {
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState("all"),
    [selected, setSelected] = useState<string | null>(initialRecipe),
    [deleting, setDeleting] = useState<Recipe | null>(null);
  const [sessionPreview, setSessionPreview] = useState<ScalingForm | undefined>(
    undefined,
  );
  const information = useMemo(
    () => informationForRecipes(kitchen.recipes),
    [informationForRecipes, kitchen.recipes],
  );
  function selectRecipe(recipeId: string | null) {
    setSessionPreview(undefined);
    setSelected(recipeId);
  }
  const detail = kitchen.recipes.find((r) => r.id === selected),
    q = normalizeName(query),
    rounding = kitchen.preferences.rounding;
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
      await update(() => ({ recipes: { put: [copy] } }));
      selectRecipe(copy.id);
    } catch {
      /* Global storage error remains visible. */
    }
  }
  const ingredientReferences = detail
    ? recipeIngredientReferences(detail, kitchen, sessionPreview)
    : [];
  const convertTemperatures = useMemo(
    () => !!detail && canConvertPreparationTemperatures(detail.steps),
    [detail?.steps],
  );
  if (detail)
    return (
      <>
        <button className="text-button back" onClick={() => selectRecipe(null)}>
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
            <p>{detail.tags.join(" · ")}</p>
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
                  return {
                    recipes: { put: [{ ...r, favourite: !r.favourite }] },
                  };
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
        <div className="recipe-detail-layout">
          <RecipeInformation
            recipe={detail}
            preferences={kitchen.preferences}
            information={information.get(detail.id)!}
          />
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
                  onPreviewChange={setSessionPreview}
                />
              ) : detail.ingredients.length ? (
                <ul className="ingredient-list">
                  {detail.ingredients.map((l) => (
                    <li key={l.id}>
                      <span>
                        {kitchen.ingredients.find(
                          (i) => i.id === l.ingredientId,
                        )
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
                          : quantityText(l, rounding)}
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
              {detail.steps.length ? (
                <ol className="steps-list">
                  {detail.steps.map((s) => (
                    <li key={s.id}>
                      <InstructionView
                        step={s}
                        ingredients={ingredientReferences}
                        preferences={kitchen.preferences}
                        convertTemperatures={convertTemperatures}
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
        </div>
        <div className="actions detail-actions">
          <button className="secondary" onClick={() => void duplicate(detail)}>
            Dupliquer la recette
          </button>
          <button
            className="secondary"
            onClick={() =>
              download(
                recipeFilename(detail.title),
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
                    return {
                      recipes: { remove: [deleting.id] },
                      selection: { remove: [deleting.id] },
                      ...(k.draft?.form.id === deleting.id
                        ? { draft: null }
                        : {}),
                      checked: [],
                    };
                  })
                    .then(() => {
                      setDeleting(null);
                      selectRecipe(null);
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
                onClick={() => selectRecipe(r.id)}
              >
                <span className="card-top">
                  {r.status === "draft" ? "BROUILLON" : "VOTRE RECETTE"}
                  <span>{r.favourite ? "♥" : "↗"}</span>
                </span>
                <span className="recipe-card-body">
                  <span className="recipe-card-content">
                    <h2>{r.title || "Brouillon sans nom"}</h2>
                    <p>{r.description || "Une recette de votre cuisine."}</p>
                    {r.tags.length > 0 && (
                      <span className="tags">
                        {r.tags.slice(0, 3).join(" · ")}
                      </span>
                    )}
                  </span>
                  <RecipeInformation
                    recipe={r}
                    preferences={kitchen.preferences}
                    information={information.get(r.id)!}
                  />
                </span>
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
