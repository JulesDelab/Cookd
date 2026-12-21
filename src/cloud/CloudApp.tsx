import { useEffect, useMemo, useRef, useState } from "react";
import {
  defaultPreferences,
  emptyKitchen,
  newForm,
  recipeToForm,
  unitLabel,
  type RecipeForm,
} from "../domain/model";
import { errorMessage } from "../messages";
import { DraftAutosave, type AutosaveState } from "../storage/autosave";
import type { Update } from "../storage/changes";
import { ConflictError } from "../storage/repository";
import { DisplaySettings } from "../ui/DisplaySettings";
import { IngredientEditor } from "../ui/IngredientPicker";
import { RecipeEditor } from "../ui/RecipeEditor";
import { Modal } from "../ui/common";
import { ApiError, cloudClient } from "./client";
import { RecipeBook, RecipeDetails, type RecipePage } from "./RecipeBook";
import { SignIn } from "./SignIn";
import {
  editorIngredient,
  editorRecipe,
  recipeDraftSchema,
  type Account,
  type DraftState,
  type Ingredient,
  type Preferences,
  type RecipeDraft,
  type StoredRecipe,
} from "./schema";

const anonymous = cloudClient();
type PreferenceState = { version: number; preferences: Preferences };
type HomeSession =
  | { status: "checking" }
  | { status: "signed-out" }
  | { status: "signed-in"; account: Account }
  | { status: "unavailable"; message: string };
const wordmark = (
  <span className="wordmark">
    cookd<span>✳</span>
  </span>
);

export default function CloudApp() {
  const [session, setSession] = useState<HomeSession>({ status: "checking" });

  function openRecipeBook(account: Account) {
    setSession({ status: "signed-in", account });
  }

  async function loadAccount() {
    setSession({ status: "checking" });
    try {
      openRecipeBook(await anonymous<Account>("me"));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401)
        setSession({ status: "signed-out" });
      else setSession({ status: "unavailable", message: errorMessage(error) });
    }
  }
  useEffect(() => {
    void loadAccount();
  }, []);
  if (session.status === "signed-in")
    return (
      <CloudKitchen
        key={session.account.id}
        account={session.account}
        onSignOut={() => setSession({ status: "signed-out" })}
      />
    );
  return (
    <>
      <header className="topbar">{wordmark}</header>
      <main id="main">
        {session.status === "signed-out" ? (
          <SignIn onSignIn={openRecipeBook} />
        ) : session.status === "unavailable" ? (
          <div className="notice warning" role="alert">
            {session.message}
            <button className="secondary" onClick={() => void loadAccount()}>
              Réessayer
            </button>
          </div>
        ) : (
          <p role="status">Ouverture de votre cuisine…</p>
        )}
      </main>
    </>
  );
}

function CloudKitchen({
  account,
  onSignOut,
}: {
  account: Account;
  onSignOut: () => void;
}) {
  const [expired, setExpired] = useState(false);
  const request = useMemo(
    () => cloudClient(account.id, () => setExpired(true)),
    [account.id],
  );
  const [page, setPage] = useState<RecipePage>();
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [preferences, setPreferences] = useState<PreferenceState>();
  const [storedDraft, setStoredDraft] = useState<DraftState>();
  const draft = useRef<DraftState>(undefined);
  const [editor, setEditor] = useState<{
    form: RecipeForm;
    base: RecipeDraft["base"];
    key: number;
  }>();
  const editorKey = useRef(0);
  const [detail, setDetail] = useState<StoredRecipe>();
  const [view, setView] = useState<"recipes" | "ingredients" | "settings">(
    "recipes",
  );
  const [selectedIngredient, setSelectedIngredient] = useState<Ingredient>();
  const [draftState, setDraftState] = useState<AutosaveState>("saved");
  const [draftError, setDraftError] = useState("");
  const [conflicted, setConflicted] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(true);
  const running = useRef(false);
  const kitchen = {
    ...emptyKitchen(),
    recipes: detail ? [editorRecipe(detail)] : [],
    ingredients: ingredients.map(editorIngredient),
    preferences: preferences?.preferences ?? defaultPreferences(),
  };

  function acceptDraft(next: DraftState) {
    draft.current = next;
    setStoredDraft(next);
  }
  const [autosave] = useState(
    () =>
      new DraftAutosave(
        async ({ form }) => {
          const current = draft.current!;
          const next = await request<DraftState>("draft", "PUT", {
            revision: current.revision,
            draft: { form, base: current.draft!.base },
          });
          acceptDraft(next);
        },
        (state, failure) => {
          setDraftState(state);
          setDraftError(failure ? errorMessage(failure) : "");
          setConflicted(failure instanceof ConflictError);
        },
      ),
  );
  useEffect(() => {
    function protect(event: BeforeUnloadEvent) {
      if (autosave.unsaved) {
        event.preventDefault();
        event.returnValue = "";
      }
    }
    function flushWhenHidden() {
      if (document.visibilityState === "hidden" && autosave.unsaved)
        void autosave.flush().catch(() => {});
    }
    window.addEventListener("beforeunload", protect);
    document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      autosave.dispose();
      window.removeEventListener("beforeunload", protect);
      document.removeEventListener("visibilitychange", flushWhenHidden);
    };
  }, [autosave]);

  async function action(work: () => Promise<void>, propagate = false) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (error) {
      if (propagate) throw error;
      setError(errorMessage(error));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function loadKitchen() {
    const [recipes, picker, settings, latest] = await Promise.all([
      request<RecipePage>("recipes"),
      request<Ingredient[]>("ingredients"),
      request<PreferenceState>("preferences"),
      request<DraftState>("draft"),
    ]);
    setPage(recipes);
    setIngredients(picker);
    setPreferences(settings);
    acceptDraft(latest);
    return latest;
  }

  useEffect(() => {
    void action(async () => {
      await loadKitchen();
    });
  }, [request]);

  function showDraft(value: RecipeDraft) {
    setEditor({ ...value, key: ++editorKey.current });
    setView("recipes");
  }

  async function begin(recipe?: StoredRecipe) {
    await action(async () => {
      const current = draft.current!;
      if (current.draft) {
        showDraft(current.draft);
        return;
      }
      const value = recipeDraftSchema.parse({
        form: recipe ? recipeToForm(editorRecipe(recipe)) : newForm(),
        base: recipe ? { recipeId: recipe.id, version: recipe.version } : null,
      });
      try {
        const next = await request<DraftState>("draft", "PUT", {
          revision: current.revision,
          draft: value,
        });
        acceptDraft(next);
        showDraft(value);
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
        const latest = await loadKitchen();
        if (latest.draft) {
          setNotice("Un brouillon a été ouvert sur un autre appareil.");
          showDraft(latest.draft);
        } else if (recipe) {
          setDetail(await request<StoredRecipe>("recipes/" + recipe.id));
          setNotice(
            "La recette a été actualisée. Vous pouvez l’ouvrir de nouveau.",
          );
        } else {
          setNotice("Le livre a été actualisé. Vous pouvez créer une recette.");
        }
      }
    });
  }

  function schedule(form: RecipeForm) {
    autosave.schedule({ form, updatedAt: new Date().toISOString() });
  }

  async function finish(form: RecipeForm) {
    const current = draft.current!;
    const base = editor!.base;
    const result = await request<{ recipe: StoredRecipe; revision: number }>(
      base ? "recipes/" + base.recipeId : "recipes",
      base ? "PUT" : "POST",
      { revision: current.revision, draft: { base, form } },
    );
    acceptDraft({ revision: result.revision, draft: null });
    setPage(
      (page) =>
        page && {
          ...page,
          items: [
            result.recipe,
            ...page.items.filter((recipe) => recipe.id !== result.recipe.id),
          ],
        },
    );
    setDetail(result.recipe);
  }

  async function discard() {
    acceptDraft(
      await request<DraftState>("draft", "DELETE", {
        revision: draft.current!.revision,
      }),
    );
  }

  async function reloadDraft() {
    await action(async () => {
      const latest = await loadKitchen();
      await autosave.cancel();
      autosave.saved();
      setDetail(undefined);
      if (latest.draft) showDraft(latest.draft);
      else setEditor(undefined);
      setNotice("Dernière copie chargée.");
    });
  }

  async function saveIngredient(
    next: ReturnType<typeof editorIngredient>,
    expected?: Ingredient,
  ) {
    const { id, ...changes } = next;
    const saved = expected
      ? await request<Ingredient>("ingredients/" + id, "PATCH", {
          version: expected.version,
          changes,
        })
      : await request<Ingredient>("ingredients", "POST", next);
    setIngredients((list) =>
      [...list.filter((item) => item.id !== saved.id), saved].sort((a, b) =>
        a.name.localeCompare(b.name, "fr-CA"),
      ),
    );
  }

  const update: Update = async (change) => {
    const changes = change(kitchen);
    if ("replace" in changes)
      throw new Error("Cette opération est indisponible.");
    const ingredient = changes.ingredients?.put?.[0];
    if (ingredient)
      await saveIngredient(
        ingredient,
        ingredients.find((item) => item.id === ingredient.id),
      );
    if (changes.preferences && preferences) {
      setPreferences(
        await request<PreferenceState>("preferences", "PUT", {
          version: preferences.version,
          preferences: changes.preferences,
        }),
      );
    }
  };

  function open(id: string) {
    return action(async () => {
      setDetail(await request<StoredRecipe>("recipes/" + id));
    });
  }

  function resume() {
    return action(async () => {
      const latest = await loadKitchen();
      if (latest.draft) showDraft(latest.draft);
      else setNotice("Le brouillon a été terminé sur un autre appareil.");
    });
  }

  function more() {
    const cursor = page?.nextCursor;
    if (!cursor) return;
    void action(async () => {
      const next = await request<RecipePage>(
        "recipes?cursor=" + encodeURIComponent(cursor),
      );
      setPage((previous) => ({
        ...next,
        items: [
          ...(previous?.items ?? []),
          ...next.items.filter(
            (item) =>
              !previous?.items.some((displayed) => displayed.id === item.id),
          ),
        ],
      }));
    });
  }

  function navigate(next: typeof view) {
    setView(next);
    setDetail(undefined);
    setNotice("");
    setError("");
  }

  return (
    <>
      <a className="skip-link" href="#main">
        Aller au contenu
      </a>
      <header className="topbar">
        {wordmark}
        {!editor && (
          <nav aria-label="Navigation principale">
            <button
              aria-current={view === "recipes" ? "page" : undefined}
              disabled={busy}
              onClick={() => navigate("recipes")}
            >
              Recettes
            </button>
            <button
              aria-current={view === "ingredients" ? "page" : undefined}
              disabled={busy}
              onClick={() => navigate("ingredients")}
            >
              Ingrédients
            </button>
            <button
              aria-current={view === "settings" ? "page" : undefined}
              disabled={busy}
              onClick={() => navigate("settings")}
            >
              Ma cuisine
            </button>
          </nav>
        )}
      </header>
      <main id="main">
        {error && (
          <div className="notice warning" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="notice" role="status">
            {notice}
            <button className="text-button" onClick={() => setNotice("")}>
              Fermer
            </button>
          </div>
        )}
        {conflicted && editor && (
          <div className="notice warning" role="alert">
            <p>
              Le brouillon a changé sur un autre appareil. Votre saisie est
              toujours affichée.
            </p>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => void reloadDraft()}
            >
              Remplacer ma saisie par la dernière copie
            </button>
          </div>
        )}
        {!page || !storedDraft ? (
          <>
            <div className="page-heading library-heading">
              <h1>Mes recettes</h1>
            </div>
            {busy ? (
              <p role="status">Chargement…</p>
            ) : (
              <button
                className="secondary"
                onClick={() =>
                  void action(async () => {
                    await loadKitchen();
                  })
                }
              >
                Réessayer
              </button>
            )}
          </>
        ) : editor ? (
          <RecipeEditor
            key={editor.key}
            initial={editor.form}
            kitchen={kitchen}
            update={update}
            flush={() => autosave.flush()}
            cancelDraft={() => autosave.cancel()}
            scheduleDraft={schedule}
            draftSaved={() => autosave.saved()}
            failDraft={(form, error) =>
              autosave.failed(
                { form, updatedAt: new Date().toISOString() },
                error,
              )
            }
            draftState={draftState}
            draftError={draftError}
            cloud={{ editing: !!editor.base, save: finish, discard }}
            onClose={(message) => {
              setEditor(undefined);
              setNotice(message);
            }}
          />
        ) : view === "recipes" ? (
          detail ? (
            <RecipeDetails
              key={detail.id + ":" + detail.version}
              recipe={detail}
              kitchen={kitchen}
              busy={busy}
              back={() => setDetail(undefined)}
              edit={() => void begin(detail)}
              reload={() => void open(detail.id)}
              remove={() =>
                action(async () => {
                  await request("recipes/" + detail.id, "DELETE", {
                    version: detail.version,
                  });
                  setPage(
                    (page) =>
                      page && {
                        ...page,
                        items: page.items.filter(
                          (item) => item.id !== detail.id,
                        ),
                      },
                  );
                  setDetail(undefined);
                  setNotice("Recette supprimée.");
                }, true)
              }
            />
          ) : (
            <RecipeBook
              page={page}
              hasDraft={!!storedDraft.draft}
              busy={busy}
              newRecipe={() => void begin()}
              resume={() => void resume()}
              open={(id) => void open(id)}
              more={more}
            />
          )
        ) : view === "ingredients" ? (
          <>
            <div className="page-heading">
              <h1>Mes ingrédients</h1>
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void action(async () =>
                    setIngredients(await request<Ingredient[]>("ingredients")),
                  )
                }
              >
                Actualiser
              </button>
            </div>
            {ingredients.length ? (
              <div className="paper match-list">
                {ingredients.map((ingredient) => (
                  <button
                    className="match"
                    key={ingredient.id}
                    onClick={() => setSelectedIngredient(ingredient)}
                  >
                    <strong>{ingredient.name}</strong>
                    <small>
                      {unitLabel(ingredient.defaultUnit)} · Modifier
                    </small>
                  </button>
                ))}
              </div>
            ) : (
              <p>Les ingrédients ajoutés dans l’éditeur apparaîtront ici.</p>
            )}
            {selectedIngredient && (
              <Modal
                title="Modifier l’ingrédient"
                onClose={() => setSelectedIngredient(undefined)}
              >
                <IngredientEditor
                  initial={editorIngredient(selectedIngredient)}
                  onCancel={() => setSelectedIngredient(undefined)}
                  onSave={async (value) => {
                    await saveIngredient(value, selectedIngredient);
                    setSelectedIngredient(undefined);
                  }}
                />
              </Modal>
            )}
          </>
        ) : (
          <>
            <div className="page-heading">
              <h1>Ma cuisine</h1>
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void action(async () => {
                    setPreferences(
                      await request<PreferenceState>("preferences"),
                    );
                  })
                }
              >
                Actualiser les réglages
              </button>
            </div>
            <section className="paper form-stack">
              <p>{account.email}</p>
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void action(async () => {
                    await request("auth/sign-out", "POST", {});
                    onSignOut();
                  })
                }
              >
                Se déconnecter
              </button>
            </section>
            <DisplaySettings kitchen={kitchen} update={update} />
          </>
        )}
        {expired && (
          <Modal title="Session expirée" onClose={() => setExpired(false)}>
            <SignIn account={account} onSignIn={() => setExpired(false)} />
          </Modal>
        )}
      </main>
    </>
  );
}
