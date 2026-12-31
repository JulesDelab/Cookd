import { useEffect, useRef, useState } from "react";
import type { CookingSession, Kitchen, ScalingForm } from "../domain/model";
import { foldName } from "../domain/ingredients";
import { recipeIngredientReferences } from "../domain/ingredientMentions";
import { decimalText, quantityText } from "../domain/display";
import { resolveSession } from "../domain/sessions";
import { canConvertPreparationTemperatures } from "../domain/temperatures";
import { errorMessage } from "../messages";
import type { Update } from "../storage/changes";
import { ErrorNotice, ErrorText, Loader, Modal } from "../ui/common";
import { InstructionView } from "../ui/Instructions";
import {
  filledFavouriteIcon,
  RecipeFavouriteButton,
} from "../ui/RecipeFavouriteButton";
import { RecipeInformation } from "../ui/RecipeInformation";
import type { CookingTimerStart } from "../domain/cookingTimers";
import { RecipeScaling, SessionSummary } from "../ui/RecipeScaling";
import { ApiError, type apiClient } from "./client";
import type { StoredSession } from "./planning";
import {
  editorRecipe,
  recipeQueryLimit,
  type DraftSummary,
  type StoredRecipe,
} from "./schema";
import type { RecipePage } from "./useCookbook";

type CardProps = {
  kitchen: Kitchen;
  busy: boolean;
  open: (id: string) => void;
};

const headingInitial = (title: string) =>
  Array.from(foldName(title))[0]?.toLocaleUpperCase("fr-CA") || "#";

export function RecipeBook({
  page,
  kitchen,
  actionError,
  pageError,
  retryPage,
  retryKitchen,
  pending,
  loadingFirstPage,
  drafts,
  busy,
  recipeActionsDisabled,
  query,
  setQuery,
  favourites,
  setFavourites,
  newRecipe,
  resume,
  open,
}: CardProps & {
  page: RecipePage | undefined;
  actionError: string;
  pageError: string | undefined;
  retryPage: () => void;
  retryKitchen?: () => void;
  pending: boolean;
  loadingFirstPage: boolean;
  drafts: DraftSummary[];
  recipeActionsDisabled: boolean;
  query: string;
  setQuery: (query: string) => void;
  favourites: boolean;
  setFavourites: (favourites: boolean) => void;
  newRecipe: () => void;
  resume: (id: string) => void;
}) {
  const empty =
    page?.items.length === 0 &&
    page.nextCursor === null &&
    !pending &&
    !pageError &&
    !favourites &&
    !query.trim();
  const cards = { kitchen, busy, open };
  return (
    <section className="cookbook cookbook-index">
      <div className="cookbook-heading cookbook-page-heading">
        <h1>Vos recettes</h1>
        <div className="actions">
          <button
            type="button"
            className="filled-button"
            disabled={recipeActionsDisabled}
            onClick={newRecipe}
          >
            {empty && !drafts.length
              ? "+ Ajouter votre première recette"
              : "+ Ajouter une recette"}
          </button>
        </div>
      </div>
      <ErrorNotice message={actionError} onRetry={retryKitchen} />
      {!!drafts.length && (
        <section
          className="cookbook-drafts"
          aria-labelledby="cookbook-drafts-heading"
        >
          <h2 id="cookbook-drafts-heading">Brouillons</h2>
          <ul>
            {drafts.map(({ id, title }) => {
              const label = title.trim() || "Recette sans titre";
              return (
                <li key={id}>
                  <strong>{label}</strong>
                  <button
                    type="button"
                    className="ghost-button"
                    aria-label={`Reprendre le brouillon · ${label}`}
                    disabled={recipeActionsDisabled}
                    onClick={() => resume(id)}
                  >
                    Reprendre
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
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
                placeholder="Recette, note ou ingrédient…"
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
          {page && (page.items.length > 0 || (!pending && !pageError)) && (
            <RecipeContents page={page} {...cards} />
          )}
          {pending && (
            <div
              className={page?.items.length ? "cookbook-progress" : undefined}
            >
              <Loader
                label={
                  loadingFirstPage
                    ? "Chargement des recettes"
                    : "Chargement de la suite du livre"
                }
              />
            </div>
          )}
          <ErrorNotice message={pageError ?? ""} onRetry={retryPage} />
        </>
      )}
    </section>
  );
}

function RecipeContents({
  page,
  kitchen,
  busy,
  open,
}: CardProps & { page: RecipePage }) {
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
                          src={filledFavouriteIcon}
                          alt="Favori"
                          width={18}
                          height={18}
                        />
                      )}
                      <span className="cookbook-dots" aria-hidden="true" />
                    </span>
                    <RecipeInformation
                      cookbook
                      prepMinutes={recipe.prepMinutes}
                      cookMinutes={recipe.cookMinutes}
                      portions={recipe.portions}
                      ingredientCount={recipe.ingredientCount}
                    />
                    <span className="cookbook-entry-description">
                      {recipe.notesPreview && (
                        <small>{recipe.notesPreview}</small>
                      )}
                      {!!preview.length && (
                        <small>
                          {preview.join(", ")}
                          {remaining > 0 &&
                            ` et ${remaining} autre${remaining === 1 ? "" : "s"}`}
                        </small>
                      )}
                    </span>
                  </span>
                </a>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="cookbook-empty" role="status">
          <h2>Aucune recette trouvée.</h2>
          <p>Essayez une autre recherche ou un autre filtre.</p>
        </div>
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
  hasDraft,
  toggleFavourite,
  remove,
  reload,
  request,
  update,
  startTimer,
  activeTimerSources,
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
  hasDraft?: boolean;
  toggleFavourite: () => void;
  remove: () => Promise<void>;
  reload: () => void;
  request: ReturnType<typeof apiClient>;
  update: Update;
  startTimer: (timer: CookingTimerStart) => void;
  activeTimerSources: ReadonlySet<string>;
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
  const savedScaling = storedSession && { ...storedSession, inputDraft: null };
  const adjustment =
    savedScaling &&
    resolveSession(
      currentRecipe,
      savedScaling,
      kitchen.preferences.measures,
      kitchen.ingredients,
    );
  const scaled =
    adjustment && !("error" in adjustment) ? adjustment : undefined;
  const portions = scaled?.portions ?? recipe.portions;
  const adjustmentFactor = scaled && decimalText(scaled.factor);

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
            className="filled-button"
            disabled={busy}
            onClick={edit}
          >
            {hasDraft ? "Reprendre le brouillon" : "Modifier la recette"}
          </button>
        </div>
      </div>
      <div className="cookbook-heading">
        <h1>{recipe.title}</h1>
        <RecipeFavouriteButton
          favourite={favourite}
          saving={favouriteSaving}
          disabled={busy}
          onToggle={toggleFavourite}
        />
      </div>
      <ErrorNotice message={favouriteError ?? ""} />
      <RecipeInformation
        prepMinutes={recipe.prepMinutes}
        cookMinutes={recipe.cookMinutes}
        portions={portions}
        ingredientCount={recipe.ingredients.length}
      />
      <div className="cookbook-columns">
        <section>
          <div className="cookbook-heading cookbook-ingredients-heading">
            <h2>Ingrédients</h2>
            {!showScaling && (
              <div className="actions cookbook-adjustment">
                {adjustmentFactor && adjustmentFactor !== "1" && (
                  <span className="cookbook-adjustment-factor">
                    ×{adjustmentFactor}
                  </span>
                )}
                <button
                  ref={adapt}
                  type="button"
                  className="text-button"
                  onClick={() => setShowScaling(true)}
                  disabled={busy || storedSession === undefined}
                >
                  Adapter les quantités
                </button>
              </div>
            )}
          </div>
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
              {savedScaling && (
                <div className="cookbook-scale-summary">
                  <SessionSummary
                    recipe={currentRecipe}
                    kitchen={cookingKitchen}
                    session={savedScaling}
                  />
                </div>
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
            {recipe.steps.map((step, index) => (
              <li key={step.id}>
                <InstructionView
                  step={step}
                  ingredients={refs}
                  preferences={kitchen.preferences}
                  convertTemperatures={convert}
                  timerControls={{
                    recipeId: recipe.id,
                    activeSources: activeTimerSources,
                    start: (sourceId, milliseconds) =>
                      startTimer({
                        sourceId,
                        recipeTitle: recipe.title,
                        stepNumber: index + 1,
                        milliseconds,
                      }),
                  }}
                />
              </li>
            ))}
          </ol>
          {recipe.notes.trim() && (
            <>
              <h3>Notes</h3>
              <p className="preserve">{recipe.notes}</p>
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
              className="ghost-button"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              Annuler
            </button>
            {failure && (
              <button
                type="button"
                className="ghost-button"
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
              className="filled-button"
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
