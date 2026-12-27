import { useEffect, useMemo, useState } from "react";
import type { CookingSession, Kitchen, ScalingForm } from "../domain/model";
import { recipeIngredientReferences } from "../domain/ingredientMentions";
import { quantityText } from "../domain/display";
import { preparationInformation } from "../domain/recipeInformation";
import { canConvertPreparationTemperatures } from "../domain/temperatures";
import { errorMessage } from "../messages";
import type { Update } from "../storage/changes";
import { ErrorNotice, ErrorText, Loader, Modal } from "../ui/common";
import { InstructionView } from "../ui/Instructions";
import { RecipeInformation } from "../ui/RecipeInformation";
import { SessionControls, SessionSummary } from "../ui/SessionControls";
import { ApiError, type apiClient } from "./client";
import type { StoredSession } from "./planning";
import {
  editorRecipe,
  recipeQueryLimit,
  type RecipeSummary,
  type StoredRecipe,
} from "./schema";

export type RecipePage = { items: RecipeSummary[]; nextCursor: string | null };

export function RecipeBook({
  page,
  kitchen,
  actionError,
  dismissActionError,
  draftTitle,
  busy,
  query,
  setQuery,
  favourites,
  setFavourites,
  request,
  newRecipe,
  resume,
  open,
  more,
}: {
  page: RecipePage;
  kitchen: Kitchen;
  actionError: string;
  dismissActionError: (message: string) => void;
  draftTitle: string | undefined;
  busy: boolean;
  query: string;
  setQuery: (query: string) => void;
  favourites: boolean;
  setFavourites: (favourites: boolean) => void;
  request: ReturnType<typeof apiClient>;
  newRecipe: () => void;
  resume: () => void;
  open: (id: string) => void;
  more: () => void;
}) {
  const search = new URLSearchParams();
  if (query.trim()) search.set("q", query.trim());
  if (favourites) search.set("favourites", "true");
  const filters = search.toString();
  const hasDraft = draftTitle !== undefined;
  const empty = page.items.length === 0 && !page.nextCursor;
  const cards = { kitchen, busy, open };
  return (
    <>
      {(!filters || empty) && <ErrorNotice message={actionError} />}
      <div className="page-heading">
        <h1>Vos recettes</h1>
        {!hasDraft && !empty && (
          <button className="primary" disabled={busy} onClick={newRecipe}>
            + Ajouter une recette
          </button>
        )}
      </div>
      {hasDraft && (
        <div className="notice draft-banner">
          <div>
            <strong>Reprenez là où vous en étiez.</strong>
            <p>{draftTitle?.trim() || "Votre recette en cours"}</p>
          </div>
          <button className="secondary" onClick={resume} disabled={busy}>
            Reprendre le brouillon →
          </button>
        </div>
      )}
      {empty ? (
        <section className="empty-library">
          <div className="book-art" aria-hidden="true">
            <span>✳</span>
          </div>
          <h2>
            Une page blanche.
            <br />
            De bons repas à venir.
          </h2>
          <p>Aucune recette enregistrée pour le moment.</p>
          {!hasDraft && (
            <button className="primary" disabled={busy} onClick={newRecipe}>
              + Ajouter votre première recette
            </button>
          )}
        </section>
      ) : (
        <>
          <div className="library-tools">
            <label className="search-label">
              <span className="sr-only">Rechercher une recette</span>
              <input
                type="search"
                placeholder="Recette, mot-clé ou ingrédient…"
                maxLength={recipeQueryLimit}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <div
              className="filters"
              role="group"
              aria-label="Filtres de recettes"
            >
              <button
                aria-pressed={!favourites}
                onClick={() => setFavourites(false)}
              >
                Toutes
              </button>
              <button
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
              request={request}
              actionError={actionError}
              dismissActionError={dismissActionError}
              {...cards}
            />
          ) : (
            <RecipeCards page={page} more={more} {...cards} />
          )}
        </>
      )}
    </>
  );
}

type CardProps = {
  kitchen: Kitchen;
  busy: boolean;
  open: (id: string) => void;
};

function FilteredRecipes({
  filters,
  request,
  actionError,
  dismissActionError,
  ...cards
}: CardProps & {
  filters: string;
  request: ReturnType<typeof apiClient>;
  actionError: string;
  dismissActionError: (message: string) => void;
}) {
  const [page, setPage] = useState<RecipePage>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  async function load(cursor?: string) {
    setLoading(true);
    setError("");
    const params = new URLSearchParams(filters);
    if (cursor) params.set("cursor", cursor);
    try {
      const next = await request<RecipePage>(`recipes?${params}`);
      setPage((previous) => ({
        ...next,
        items:
          cursor && previous ? [...previous.items, ...next.items] : next.items,
      }));
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 200);
    return () => window.clearTimeout(timer);
  }, [filters, request]);

  return (
    <>
      {actionError !== error && <ErrorNotice message={actionError} />}
      <ErrorNotice
        message={error}
        onRetry={() => {
          dismissActionError(error);
          void load(page?.nextCursor ?? undefined);
        }}
      />
      {page && (
        <RecipeCards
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

function RecipeCards({
  page,
  kitchen,
  busy,
  open,
  more,
}: CardProps & { page: RecipePage; more: () => void }) {
  const names = useMemo(
    () => new Map(kitchen.ingredients.map(({ id, name }) => [id, name])),
    [kitchen.ingredients],
  );
  return (
    <>
      {page.items.length > 0 ? (
        <div className="recipe-grid">
          {page.items.map((recipe) => {
            const preview = recipe.ingredientPreview
              .map((id) => names.get(id))
              .filter(Boolean);
            return (
              <button
                className="recipe-card"
                key={recipe.id}
                disabled={busy}
                onClick={() => open(recipe.id)}
              >
                <span className="card-top">
                  <span>Votre recette</span>
                  {recipe.favourite ? (
                    <span role="img" aria-label="Favori">
                      ♥
                    </span>
                  ) : (
                    <span aria-hidden="true">↗</span>
                  )}
                </span>
                <span className="recipe-card-body">
                  <span className="recipe-card-content">
                    <span className="recipe-card-title">{recipe.title}</span>
                    {recipe.description && (
                      <span className="recipe-card-description">
                        {recipe.description}
                      </span>
                    )}
                    {preview.length > 0 && (
                      <span className="recipe-card-ingredients">
                        {preview.join(", ")}
                        {preview.length < recipe.ingredientCount ? "…" : ""}
                      </span>
                    )}
                    {recipe.tags.length > 0 && (
                      <span className="tags">
                        {recipe.tags.slice(0, 3).join(" · ")}
                      </span>
                    )}
                  </span>
                  <RecipeInformation
                    portions={recipe.portions}
                    ingredientCount={recipe.ingredientCount}
                    preferences={kitchen.preferences}
                  />
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="empty" role="status">
          <h2>Aucune recette trouvée.</h2>
          <p>Essayez un autre nom, mot-clé ou filtre.</p>
        </div>
      )}
      {page.nextCursor && (
        <button
          className="secondary recipe-more"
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
  const favouriteLabel = recipe.favourite
    ? "Retirer des favoris"
    : "Ajouter aux favoris";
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
  const refsByLine = new Map(
    refs.map((reference) => [reference.lineId, reference]),
  );
  const convert = canConvertPreparationTemperatures(recipe.steps);
  const preparation = useMemo(
    () => preparationInformation(recipe.steps),
    [recipe.steps],
  );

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
    <>
      <button className="text-button back" onClick={back} disabled={busy}>
        ← Toutes les recettes
      </button>
      <div className="page-heading">
        <div>
          <h1>{recipe.title}</h1>
          {recipe.tags.length > 0 && <p>{recipe.tags.join(" · ")}</p>}
        </div>
        <div className="actions recipe-heading-actions">
          <button className="primary" disabled={busy} onClick={edit}>
            Modifier la recette
          </button>
          <button
            type="button"
            className="secondary recipe-favourite-toggle"
            data-favourite={recipe.favourite}
            aria-disabled={busy}
            aria-label={favouriteLabel}
            title={favouriteLabel}
            onClick={() => {
              if (!busy) toggleFavourite();
            }}
          >
            <img
              src={recipe.favourite ? "/favorites-filled.svg" : "/favorites.svg"}
              alt=""
              width={24}
              height={24}
            />
          </button>
        </div>
      </div>
      {recipe.description && (
        <p className="recipe-intro">{recipe.description}</p>
      )}
      <div className="recipe-detail-layout">
        <RecipeInformation
          portions={recipe.portions}
          ingredientCount={recipe.ingredients.length}
          preferences={kitchen.preferences}
          preparation={preparation}
        />
        <div className="detail-grid">
          <section className="paper">
            <h2>Ingrédients</h2>
            <div className="ingredient-scaling">
              {showScaling ? (
                <>
                  <SessionControls
                    recipe={currentRecipe}
                    kitchen={cookingKitchen}
                    update={update}
                    onSave={saveScaling}
                    onPreviewChange={setPreview}
                    allowShopping
                    disabled={busy}
                  />
                  <button
                    className="text-button"
                    onClick={closeScaling}
                    disabled={busy}
                  >
                    Annuler l’ajustement
                  </button>
                </>
              ) : (
                <>
                  {storedSession && (
                    <SessionSummary
                      recipe={currentRecipe}
                      kitchen={cookingKitchen}
                      session={storedSession}
                    />
                  )}
                  <button
                    className="secondary"
                    onClick={() => setShowScaling(true)}
                    disabled={busy || storedSession === undefined}
                  >
                    Adapter les quantités
                  </button>
                  {scalingError && (
                    <>
                      <ErrorText>{scalingError}</ErrorText>
                      <button
                        className="text-button"
                        onClick={() => setScalingRetry((retry) => retry + 1)}
                      >
                        Recharger les quantités
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
            <ul className="ingredient-list">
              {recipe.ingredients.map((line) => {
                const reference = refsByLine.get(line.id);
                return (
                  <li key={line.id}>
                    <span>{reference?.name ?? "Ingrédient introuvable"}</span>
                    <strong>
                      {reference?.quantity ??
                        (line.kind === "taste"
                          ? "Au goût"
                          : quantityText(line, kitchen.preferences.rounding))}
                    </strong>
                  </li>
                );
              })}
            </ul>
          </section>
          <section className="paper">
            <h2>Préparation</h2>
            <ol className="steps-list">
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
      </div>
      <div className="actions detail-actions">
        <button
          className="text-button danger"
          onClick={() => setConfirming(true)}
          disabled={busy}
        >
          Supprimer la recette
        </button>
      </div>
      {confirming && (
        <Modal
          title="Supprimer cette recette ?"
          onClose={() => {
            if (!busy) setConfirming(false);
          }}
        >
          <p>Cette action est définitive.</p>
          <ErrorText>{failure}</ErrorText>
          <div className="actions">
            <button
              className="secondary"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              Annuler
            </button>
            {failure ? (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setConfirming(false);
                  reload();
                }}
              >
                Charger la dernière copie
              </button>
            ) : (
              <button
                className="danger-button"
                disabled={busy}
                onClick={() =>
                  void remove().catch((error: Error) =>
                    setFailure(error.message),
                  )
                }
              >
                Supprimer
              </button>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
