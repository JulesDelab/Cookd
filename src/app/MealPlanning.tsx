import { useEffect, useMemo, useRef, useState } from "react";
import { emptyKitchen, type CookingSession } from "../domain/model";
import { newSession } from "../domain/sessions";
import { errorMessage } from "../messages";
import type { Update } from "../storage/changes";
import { ShoppingList } from "../ui/ShoppingList";
import { SessionControls, SessionSummary } from "../ui/SessionControls";
import { ErrorNotice, Loader, Modal } from "../ui/common";
import type { apiClient } from "./client";
import {
  checkResult,
  saveCookingSession,
  shoppingPlan,
  type PreferenceState,
  type ShoppingSnapshot,
} from "./planning";
import { editorIngredient, type Ingredient } from "./schema";
import type { RecipePage } from "./useCookbook";

export function MealPlanning({
  request,
  page,
  loadingRecipes,
  recipeError,
  retryRecipes,
  refreshRecipes,
  onRecipes,
  saveIngredient,
  acceptIngredients,
  acceptPreferences,
}: {
  request: ReturnType<typeof apiClient>;
  page: RecipePage | undefined;
  loadingRecipes: boolean;
  recipeError: string | undefined;
  retryRecipes: () => void;
  refreshRecipes: () => void;
  onRecipes: () => void;
  saveIngredient: (
    next: ReturnType<typeof editorIngredient>,
    expected: Ingredient,
  ) => Promise<Ingredient>;
  acceptIngredients: (ingredients: Ingredient[]) => void;
  acceptPreferences: (settings: PreferenceState) => void;
}) {
  const [snapshot, setSnapshot] = useState<ShoppingSnapshot>();
  const [selected, setSelected] = useState("");
  const [editing, setEditing] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const pending = useRef(false);

  async function load() {
    const fresh = await request<ShoppingSnapshot>("shopping");
    setSnapshot(fresh);
    acceptIngredients(fresh.ingredients);
    acceptPreferences(fresh.settings);
  }

  async function run(operation: () => Promise<void>, propagate = false) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (error) {
      if (propagate) throw error;
      setError(errorMessage(error));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    void run(load);
  }, [request]);

  async function saveSession(value: CookingSession) {
    const version =
      snapshot?.sessions.find((session) => session.recipeId === value.recipeId)
        ?.version ?? null;
    await saveCookingSession(request, value, version);
    await load();
  }

  const plan = useMemo(() => snapshot && shoppingPlan(snapshot), [snapshot]);
  const kitchen = plan?.kitchen;
  const editorRecipe = kitchen?.recipes.find((recipe) => recipe.id === editing);
  const candidates = (page?.items ?? []).filter(
    (recipe) => !kitchen?.recipes.some((item) => item.id === recipe.id),
  );
  const candidate = candidates.find((recipe) => recipe.id === selected);
  const editorKitchen = { ...emptyKitchen(), ...kitchen, recipes: [] };
  const updateIngredient: Update = async (change) => {
    const changes = change(editorKitchen);
    const ingredient = changes.ingredients?.put?.[0];
    const expected = snapshot?.ingredients.find(
      (item) => item.id === ingredient?.id,
    );
    if (ingredient && expected)
      await run(async () => {
        const saved = await saveIngredient(ingredient, expected);
        setSnapshot(
          (current) =>
            current && {
              ...current,
              ingredients: current.ingredients.map((item) =>
                item.id === saved.id ? saved : item,
              ),
            },
        );
      }, true);
  };

  return (
    <>
      <div className="actions grocery-generated-actions">
        <button
          className="secondary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              refreshRecipes();
              await load();
            })
          }
        >
          Actualiser la liste
        </button>
      </div>
      {error && (
        <div className="notice warning" role="alert">
          {error}
        </div>
      )}
      {!snapshot || !plan || !kitchen ? (
        busy && <Loader label="Chargement de la liste d’épicerie" />
      ) : (
        <div className="plan-grid">
          <section className="paper form-stack">
            <h2>Recettes au menu</h2>
            {kitchen.recipes.length === 0 && candidates.length > 0 && (
              <p>
                Aucune recette au menu. Choisissez celles que vous voulez
                préparer.
              </p>
            )}
            {kitchen.recipes.map((recipe) => {
              const session = snapshot.sessions.find(
                (item) => item.recipeId === recipe.id,
              )!;
              return (
                <div className="plan-recipe form-stack" key={recipe.id}>
                  <h3>{recipe.title}</h3>
                  <SessionSummary
                    recipe={recipe}
                    kitchen={kitchen}
                    session={session}
                  />
                  <div className="actions">
                    <button
                      className="secondary"
                      disabled={busy}
                      aria-label={`Adapter les quantités pour ${recipe.title}`}
                      onClick={() => setEditing(recipe.id)}
                    >
                      Adapter les quantités
                    </button>
                    <button
                      className="text-button"
                      disabled={busy}
                      aria-label={`Retirer ${recipe.title} de la liste`}
                      onClick={() =>
                        void run(() =>
                          saveSession({
                            ...session,
                            includedInShopping: false,
                          }),
                        )
                      }
                    >
                      Retirer de la liste
                    </button>
                  </div>
                </div>
              );
            })}
            {candidates.length > 0 && (
              <>
                <label>
                  Recette à ajouter
                  <select
                    value={candidate?.id ?? ""}
                    onChange={(event) => setSelected(event.target.value)}
                    disabled={busy}
                  >
                    <option value="">Choisir une recette</option>
                    {candidates.map((recipe) => (
                      <option key={recipe.id} value={recipe.id}>
                        {recipe.title}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="primary"
                  disabled={busy || !candidate}
                  onClick={() => {
                    if (!candidate) return;
                    const session =
                      snapshot.sessions.find(
                        (item) => item.recipeId === candidate.id,
                      ) ?? newSession(candidate);
                    void run(async () => {
                      await saveSession({
                        ...session,
                        includedInShopping: true,
                      });
                      setSelected("");
                    });
                  }}
                >
                  Ajouter à la liste d’épicerie
                </button>
              </>
            )}
            {loadingRecipes && !page && (
              <Loader label="Chargement des recettes" />
            )}
            <ErrorNotice message={recipeError ?? ""} onRetry={retryRecipes} />
            {page?.nextCursor === null &&
              !page.items.length &&
              !kitchen.recipes.length && (
                <>
                  <p>Enregistrez une recette pour planifier vos repas.</p>
                  <button className="secondary" onClick={onRecipes}>
                    Voir mes recettes
                  </button>
                </>
              )}
          </section>
          <ShoppingList
            kitchen={kitchen}
            list={plan.list}
            busy={busy || !!editing}
            setSubtractPantry={(subtractPantry) =>
              void run(async () => {
                const settings = await request<PreferenceState>(
                  "preferences",
                  "PUT",
                  {
                    version: snapshot.settings.version,
                    preferences: {
                      ...snapshot.settings.preferences,
                      subtractPantry,
                    },
                  },
                );
                setSnapshot({ ...snapshot, settings });
                acceptPreferences(settings);
              })
            }
            setCheck={(row, checked) =>
              void run(async () => {
                const { ingredient, unit } = row;
                const key = {
                  ingredientId: ingredient.id,
                  unit,
                };
                const result = checked ? checkResult(row) : null;
                await request("shopping/checks", "PUT", { ...key, result });
                const checks = snapshot.checks.filter(
                  (item) =>
                    item.ingredientId !== key.ingredientId ||
                    item.unit !== unit,
                );
                setSnapshot({
                  ...snapshot,
                  checks: result ? [...checks, { ...key, result }] : checks,
                });
              })
            }
          />
        </div>
      )}
      {editorRecipe && (
        <Modal
          title={`Adapter les quantités · ${editorRecipe.title}`}
          onClose={() => {
            if (!pending.current) setEditing(undefined);
          }}
        >
          <SessionControls
            recipe={editorRecipe}
            kitchen={editorKitchen}
            update={updateIngredient}
            disabled={busy}
            onSave={(session) =>
              run(async () => {
                await saveSession(session);
                setEditing(undefined);
              }, true)
            }
          />
        </Modal>
      )}
    </>
  );
}
