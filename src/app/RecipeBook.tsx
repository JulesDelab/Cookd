import { useEffect, useRef, useState } from "react";
import type { CookingSession, Kitchen, ScalingForm } from "../domain/model";
import { foldName } from "../domain/ingredients";
import { recipeIngredientReferences } from "../domain/ingredientMentions";
import { decimalText, quantityText } from "../domain/display";
import { preparationCues } from "../domain/recipeInformation";
import {
  canConvertPreparationTemperatures,
  displayTemperatures,
} from "../domain/temperatures";
import { errorMessage } from "../messages";
import type { Update } from "../storage/changes";
import { ErrorNotice, ErrorText, Loader, Modal } from "../ui/common";
import { InstructionView } from "../ui/Instructions";
import { RecipeScaling } from "../ui/RecipeScaling";
import { SessionSummary } from "../ui/SessionControls";
import { ApiError, type apiClient } from "./client";
import type { StoredSession } from "./planning";
import {
  editorRecipe,
  recipeQueryLimit,
  type RecipeSummary,
  type StoredRecipe,
} from "./schema";

export type RecipePage = { items: RecipeSummary[]; nextCursor: string | null };

type CardProps = {
  kitchen: Kitchen;
  busy: boolean;
  open: (id: string) => void;
};

export function pagesTogether(
  previous: RecipePage | undefined,
  next: RecipePage,
) {
  const seen = new Set(previous?.items.map(({ id }) => id));
  return {
    ...next,
    items: [
      ...(previous?.items ?? []),
      ...next.items.filter(({ id }) => !seen.has(id)),
    ],
  };
}

const headingInitial = (title: string) =>
  Array.from(foldName(title))[0]?.toLocaleUpperCase("fr-CA") || "#";

export function RecipeBook({
  page,
  kitchen,
  actionError,
  pageError,
  retryPage,
  draftTitle,
  busy,
  query,
  setQuery,
  favourites,
  setFavourites,
  loadRecipes,
  newRecipe,
  resume,
  open,
  more,
}: CardProps & {
  page: RecipePage;
  actionError: string;
  pageError: string;
  retryPage: () => void;
  draftTitle: string | undefined;
  query: string;
  setQuery: (query: string) => void;
  favourites: boolean;
  setFavourites: (favourites: boolean) => void;
  loadRecipes: (params: URLSearchParams) => Promise<RecipePage>;
  newRecipe: () => void;
  resume: () => void;
  more: () => void;
}) {
  const search = new URLSearchParams();
  if (query.trim()) search.set("q", query.trim());
  if (favourites) search.set("favourites", "true");
  const filters = search.toString();
  const hasDraft = draftTitle !== undefined;
  const empty = !page.items.length && !page.nextCursor && !pageError;
  const cards = { kitchen, busy, open };
  return (
    <section className="cookbook cookbook-index">
      <div className="cookbook-heading cookbook-page-heading">
        <h1>Vos recettes</h1>
        <div className="actions">
          {hasDraft ? (
            <>
              <span className="cookbook-draft-title">
                <small>Brouillon en cours</small>
                <strong>{draftTitle.trim() || "Votre recette en cours"}</strong>
              </span>
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={resume}
              >
                Reprendre
              </button>
            </>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={newRecipe}
            >
              {empty
                ? "+ Ajouter votre première recette"
                : "+ Ajouter une recette"}
            </button>
          )}
        </div>
      </div>
      <ErrorNotice message={actionError} />
      <ErrorNotice message={pageError} onRetry={retryPage} />
      {empty ? (
        <div className="cookbook-empty">
          <h2>
            Une page blanche.
            <br />
            De bons repas à venir.
          </h2>
          <p>Aucune recette enregistrée pour le moment.</p>
        </div>
      ) : (
        <>
          <div className="cookbook-tools">
            <label>
              <span className="sr-only">Rechercher une recette</span>
              <input
                type="search"
                placeholder="Recette, mot-clé ou ingrédient…"
                maxLength={recipeQueryLimit}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <div role="group" aria-label="Filtres de recettes">
              <button
                type="button"
                aria-pressed={!favourites}
                onClick={() => setFavourites(false)}
              >
                Toutes
              </button>
              <button
                type="button"
                aria-pressed={favourites}
                onClick={() => setFavourites(true)}
              >
                Favoris
              </button>
            </div>
          </div>
          {filters ? (
            <FilteredRecipes
              key={filters}
              filters={filters}
              loadRecipes={loadRecipes}
              {...cards}
            />
          ) : (
            <RecipeContents
              page={page}
              {...cards}
              busy={busy || !!pageError}
              more={more}
            />
          )}
        </>
      )}
    </section>
  );
}

function FilteredRecipes({
  filters,
  loadRecipes,
  ...cards
}: CardProps & {
  filters: string;
  loadRecipes: (params: URLSearchParams) => Promise<RecipePage>;
}) {
  const [page, setPage] = useState<RecipePage>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);

  async function load(cursor?: string) {
    const id = ++requestId.current;
    setLoading(true);
    setError("");
    const params = new URLSearchParams(filters);
    if (cursor) params.set("cursor", cursor);
    try {
      const next = await loadRecipes(params);
      if (id === requestId.current)
        setPage((previous) => (cursor ? pagesTogether(previous, next) : next));
    } catch (error) {
      if (id === requestId.current) setError(errorMessage(error));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 200);
    return () => {
      window.clearTimeout(timer);
      requestId.current++;
    };
  }, [filters, loadRecipes]);

  return (
    <>
      <ErrorNotice
        message={error}
        onRetry={() => void load(page?.nextCursor ?? undefined)}
      />
      {page && (
        <RecipeContents
          {...cards}
          page={page}
          busy={cards.busy || loading || !!error}
          more={() => void load(page.nextCursor ?? undefined)}
        />
      )}
      {loading && <Loader label="Recherche des recettes" />}
    </>
  );
}

function RecipeContents({
  page,
  kitchen,
  busy,
  open,
  more,
}: CardProps & { page: RecipePage; more: () => void }) {
  const names = new Map(kitchen.ingredients.map(({ id, name }) => [id, name]));
  return (
    <>
      {page.items.length ? (
        <ol className="cookbook-contents">
          {page.items.map((recipe, index) => {
            const letter = headingInitial(recipe.title);
            const previous = page.items[index - 1];
            const preview = recipe.ingredientPreview.flatMap((id) =>
              id && names.has(id) ? [names.get(id)!] : [],
            );
            const remaining = recipe.ingredientCount - preview.length;
            return (
              <li key={recipe.id}>
                <a
                  href={`?view=recipe&recipe=${encodeURIComponent(recipe.id)}`}
                  aria-disabled={busy || undefined}
                  onClick={(event) => {
                    if (busy) {
                      event.preventDefault();
                      return;
                    }
                    if (
                      event.metaKey ||
                      event.ctrlKey ||
                      event.shiftKey ||
                      event.altKey
                    )
                      return;
                    event.preventDefault();
                    open(recipe.id);
                  }}
                >
                  <span className="cookbook-initial" aria-hidden="true">
                    {(!previous || headingInitial(previous.title) !== letter) &&
                      letter}
                  </span>
                  <span className="cookbook-entry">
                    <span className="cookbook-leader">
                      <strong>{recipe.title}</strong>
                      {recipe.favourite && (
                        <img
                          className="cookbook-heart"
                          src="/favorites-filled.svg"
                          alt="Favori"
                          width={18}
                          height={18}
                        />
                      )}
                      <span className="cookbook-dots" aria-hidden="true" />
                      <em>
                        {decimalText(recipe.portions)}{" "}
                        {recipe.portions === 1 ? "portion" : "portions"}
                      </em>
                    </span>
                    {recipe.description && <small>{recipe.description}</small>}
                    {!!preview.length && (
                      <small>
                        {preview.join(", ")}
                        {remaining > 0 &&
                          ` et ${remaining} autre${remaining === 1 ? "" : "s"}`}
                      </small>
                    )}
                    {!!recipe.tags.length && (
                      <small className="cookbook-tags">
                        {recipe.tags.slice(0, 3).join(", ")}
                      </small>
                    )}
                  </span>
                </a>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="cookbook-empty" role="status">
          <h2>Aucune recette trouvée.</h2>
          <p>Essayez un autre nom, mot-clé ou filtre.</p>
        </div>
      )}
      {page.nextCursor && (
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={more}
        >
          Afficher plus de recettes
        </button>
      )}
    </>
  );
}

export function RecipeDetails({
  recipe,
  kitchen,
  busy,
  favourite = recipe.favourite,
  favouriteSaving = false,
  favouriteError,
  back,
  edit,
  toggleFavourite,
  remove,
  reload,
  request,
  update,
  saveSession,
}: {
  recipe: StoredRecipe;
  kitchen: Kitchen;
  busy: boolean;
  favourite?: boolean;
  favouriteSaving?: boolean;
  favouriteError?: string;
  back: () => void;
  edit: () => void;
  toggleFavourite: () => void;
  remove: () => Promise<void>;
  reload: () => void;
  request: ReturnType<typeof apiClient>;
  update: Update;
  saveSession: (
    session: CookingSession,
    version: number | null,
  ) => Promise<StoredSession | undefined>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState("");
  const [storedSession, setStoredSession] = useState<StoredSession | null>();
  const [scalingError, setScalingError] = useState("");
  const [scalingRetry, setScalingRetry] = useState(0);
  const [showScaling, setShowScaling] = useState(false);
  const [preview, setPreview] = useState<ScalingForm>();
  const adapt = useRef<HTMLButtonElement>(null);
  const sessionPath = `shopping/${recipe.id}`;
  const currentRecipe = editorRecipe(recipe);
  const cookingKitchen = {
    ...kitchen,
    selection: storedSession ? [storedSession] : [],
  };
  const refs = recipeIngredientReferences(
    currentRecipe,
    cookingKitchen,
    preview,
  );
  const refsByLine = new Map(refs.map((line) => [line.lineId, line]));
  const convert = canConvertPreparationTemperatures(recipe.steps);
  const cues = recipe.steps.flatMap(({ text }) => preparationCues(text));

  useEffect(() => {
    let current = true;
    setScalingError("");
    void request<StoredSession | null>(sessionPath).then(
      (session) => {
        if (current) setStoredSession(session);
      },
      (error: unknown) => {
        if (current) setScalingError(errorMessage(error));
      },
    );
    return () => {
      current = false;
    };
  }, [request, sessionPath, scalingRetry]);

  function closeScaling() {
    setShowScaling(false);
    setPreview(undefined);
    requestAnimationFrame(() => adapt.current?.focus());
  }

  async function saveScaling(session: CookingSession) {
    try {
      const saved = await saveSession(session, storedSession?.version ?? null);
      if (!saved) return;
      setStoredSession(saved);
      closeScaling();
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409) throw error;
      setStoredSession(await request<StoredSession | null>(sessionPath));
      throw new Error(
        "Les quantités ont changé sur un autre appareil. Vérifiez votre saisie avant de réessayer.",
      );
    }
  }

  return (
    <article className="cookbook cookbook-detail">
      <div className="cookbook-heading cookbook-page-heading">
        <button
          type="button"
          className="text-button"
          onClick={back}
          disabled={busy}
        >
          ← Toutes les recettes
        </button>
        <div className="actions">
          <button
            type="button"
            className="text-button danger"
            disabled={busy}
            onClick={() => {
              setFailure("");
              setConfirming(true);
            }}
          >
            Supprimer la recette
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={edit}
          >
            Modifier la recette
          </button>
        </div>
      </div>
      <div className="cookbook-heading">
        <h1>{recipe.title}</h1>
        <button
          type="button"
          className="cookbook-favourite"
          aria-pressed={favourite}
          aria-label={favourite ? "Retirer des favoris" : "Ajouter aux favoris"}
          aria-busy={favouriteSaving}
          aria-disabled={favouriteSaving || undefined}
          disabled={busy}
          onClick={() => {
            if (!favouriteSaving) toggleFavourite();
          }}
        >
          <img src="/favorites.svg" alt="" width={24} height={24} />
          <img src="/favorites-filled.svg" alt="" width={24} height={24} />
        </button>
      </div>
      <ErrorNotice message={favouriteError ?? ""} />
      {!!recipe.tags.length && (
        <p className="cookbook-tags">{recipe.tags.join(", ")}</p>
      )}
      {recipe.description && <p className="preserve">{recipe.description}</p>}
      <dl className="cookbook-facts">
        <div>
          <dt>Ingrédients</dt>
          <dd>{recipe.ingredients.length}</dd>
        </div>
        {!!cues.length && (
          <div>
            <dt>Durées et températures</dt>
            <dd>
              {(convert
                ? cues.map((cue) =>
                    displayTemperatures(cue, kitchen.preferences),
                  )
                : cues
              ).join(", ")}
            </dd>
          </div>
        )}
      </dl>
      <div className="cookbook-columns">
        <section>
          <h2>Ingrédients</h2>
          {showScaling ? (
            <RecipeScaling
              recipe={currentRecipe}
              kitchen={cookingKitchen}
              update={update}
              busy={busy}
              onPreview={setPreview}
              onCancel={closeScaling}
              onSave={saveScaling}
            />
          ) : (
            <>
              <div className="cookbook-heading cookbook-scale-summary">
                {storedSession ? (
                  <SessionSummary
                    recipe={currentRecipe}
                    kitchen={cookingKitchen}
                    session={{ ...storedSession, inputDraft: null }}
                  />
                ) : (
                  <span>
                    {decimalText(recipe.portions)}{" "}
                    {recipe.portions === 1 ? "portion" : "portions"}
                  </span>
                )}
                <button
                  ref={adapt}
                  type="button"
                  className="text-button"
                  onClick={() => setShowScaling(true)}
                  disabled={busy || storedSession === undefined}
                >
                  Adapter
                </button>
              </div>
              {storedSession?.includedInShopping && (
                <p className="cookbook-shopping-note">
                  Sur la liste d’épicerie
                </p>
              )}
              {storedSession?.inputDraft && (
                <p className="cookbook-tip">Saisie enregistrée à compléter.</p>
              )}
              <ErrorNotice
                message={scalingError}
                onRetry={() => setScalingRetry((retry) => retry + 1)}
              />
              <ul className="cookbook-ingredients">
                {currentRecipe.ingredients.map((line) => {
                  const reference = refsByLine.get(line.id);
                  const original =
                    line.kind === "taste"
                      ? "Au goût"
                      : quantityText(line, kitchen.preferences.rounding);
                  const now = reference?.quantity ?? original;
                  return (
                    <li key={line.id}>
                      <span>{reference?.name ?? "Ingrédient introuvable"}</span>
                      <span
                        className={
                          now !== original ? "cookbook-changed" : undefined
                        }
                      >
                        {now !== original && <s>{original}</s>}
                        {now}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
        <section>
          <h2>Préparation</h2>
          <ol className="cookbook-instructions">
            {recipe.steps.map((step) => (
              <li key={step.id}>
                <InstructionView
                  step={step}
                  ingredients={refs}
                  preferences={kitchen.preferences}
                  convertTemperatures={convert}
                />
              </li>
            ))}
          </ol>
          {recipe.notes && (
            <>
              <h3>Notes</h3>
              <p className="preserve">{recipe.notes}</p>
            </>
          )}
          {recipe.source && (
            <>
              <h3>Source ou auteur</h3>
              <p className="preserve">{recipe.source}</p>
            </>
          )}
        </section>
      </div>
      {confirming && (
        <Modal
          title="Supprimer cette recette ?"
          onClose={() => {
            if (!busy) setConfirming(false);
          }}
          className="cookbook-dialog"
        >
          <p>Cette action est définitive.</p>
          <ErrorText>{failure}</ErrorText>
          <div className="actions">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              Annuler
            </button>
            {failure && (
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setConfirming(false);
                  reload();
                }}
              >
                Charger la dernière copie
              </button>
            )}
            <button
              type="button"
              className="danger-button"
              disabled={busy}
              onClick={() =>
                void remove().catch((error: unknown) =>
                  setFailure(errorMessage(error)),
                )
              }
            >
              Supprimer
            </button>
          </div>
        </Modal>
      )}
    </article>
  );
}
