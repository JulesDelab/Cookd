import {
  Activity,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  defaultPreferences,
  emptyKitchen,
  newForm,
  recipeToForm,
  type RecipeForm,
  type Ingredient as EditorIngredient,
} from "../domain/model";
import { errorMessage } from "../messages";
import { DraftAutosave, type AutosaveState } from "../storage/autosave";
import type { Update } from "../storage/changes";
import { ConflictError } from "../storage/conflict";
import { DisplaySettings } from "../ui/DisplaySettings";
import { CookingTimerTray } from "../ui/CookingTimerTray";
import { RecipeEditor } from "../ui/RecipeEditor";
import {
  DialogAnnouncementContext,
  ErrorNotice,
  Loader,
  Modal,
} from "../ui/common";
import {
  AccountDeletion,
  AccountProfile,
  ProfileMenu,
  useAvatar,
} from "./AccountProfile";
import { ApiError, apiClient } from "./client";
import cookdWordmark from "../assets/cookd-wordmark.svg";
import {
  useKitchenNavigation,
  type KitchenLocation,
  type KitchenRoute,
  type KitchenView,
} from "./kitchenNavigation";
import { PantrySection } from "./PantrySection";
import { IngredientManagement } from "./IngredientManagement";
import { groceryBrowserStorage } from "./groceryBrowser";
import { SavedGroceries } from "./SavedGroceries";
import { saveCookingSession, type PreferenceState } from "./planning";
import { PublicHome } from "./PublicHome";
import { authLinks, readAuthPage, type AuthPage } from "./publicNavigation";
import { RecipeBook, RecipeDetails } from "./RecipeBook";
import { authTitles, readEmailLink, SignIn } from "./SignIn";
import { useCookbook } from "./useCookbook";
import { useCookingTimers } from "./useCookingTimers";
import {
  editorIngredient,
  editorRecipe,
  recipeDraftSchema,
  type Account,
  type DraftState,
  type DraftSummary,
  type Ingredient,
  type RecipeDraft,
  type RecipeFavouriteResult,
  type StoredRecipe,
} from "./schema";

const sessionRequest = apiClient();
const kitchenViews = [
  ["recipes", "Recettes"],
  ["shopping", "Épicerie"],
  ["pantry", "Garde-manger"],
] as const;
type HomeSession =
  | { status: "checking" }
  | { status: "signed-out"; warning?: string; notice?: string }
  | { status: "signed-in"; account: Account }
  | { status: "reconnecting"; account: Account; hasUnsavedDraft: () => boolean }
  | { status: "unavailable"; message: string };
type KitchenReturn = KitchenLocation & { accountId: string; scroll: number };
const wordmark = (
  <img src={cookdWordmark} alt="Cookd" width={137} height={44} />
);
const homeTitle = "Cookd — Votre livre de recettes";

function replacePublicHash(hash = "") {
  const { pathname, search } = window.location;
  window.history.replaceState(
    window.history.state,
    "",
    pathname + search + hash,
  );
}

function protectUnsavedDraft(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}

export default function App() {
  const [emailLink, setEmailLink] = useState(readEmailLink);
  const [authRoute, setAuthRoute] = useState<
    | {
        page: AuthPage;
        notice?: string;
      }
    | undefined
  >(() => {
    const page = readAuthPage();
    return page ? { page } : undefined;
  });
  const [session, setSession] = useState<HomeSession>({
    status: emailLink ? "signed-out" : "checking",
  });
  const reconnectDestination = useRef<KitchenReturn | undefined>(
    window.history.state?.cookdReconnect,
  );
  const [resumedKitchen, setResumedKitchen] = useState<KitchenReturn>();
  const accountLoad = useRef(0);
  const publicMain = useRef<HTMLElement>(null);
  const screen = emailLink?.mode ?? authRoute?.page ?? "home";
  const previousScreen = useRef(screen);

  function openRecipeBook(account: Account) {
    accountLoad.current++;
    const destination = reconnectDestination.current;
    if (destination) {
      const resume = destination.accountId === account.id;
      const url = new URL(window.location.href);
      url.search = resume ? destination.search : "";
      url.hash = "";
      window.history.replaceState(
        resume ? { cookdIndex: destination.index } : null,
        "",
        url,
      );
      reconnectDestination.current = undefined;
      setResumedKitchen(resume ? destination : undefined);
    } else if (readAuthPage()) replacePublicHash();
    setEmailLink(undefined);
    setAuthRoute(undefined);
    setSession({ status: "signed-in", account });
  }

  function reconnect(
    account: Account,
    location: KitchenLocation,
    hasUnsavedDraft: () => boolean,
  ) {
    const destination = {
      ...location,
      accountId: account.id,
      scroll: window.scrollY,
    };
    reconnectDestination.current = destination;
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = authLinks["sign-in"];
    window.history.replaceState({ cookdReconnect: destination }, "", url);
    setEmailLink(undefined);
    setAuthRoute({
      page: "sign-in",
      notice: "Votre session a expiré. Reconnectez-vous pour reprendre.",
    });
    setSession({ status: "reconnecting", account, hasUnsavedDraft });
  }

  function updateAccount(account: Account) {
    setSession((current) =>
      current.status === "signed-in" && current.account.id === account.id
        ? { status: "signed-in", account }
        : current,
    );
  }

  async function loadAccount() {
    const load = ++accountLoad.current;
    setSession({ status: "checking" });
    try {
      const account = await sessionRequest<Account>("me");
      if (load === accountLoad.current) openRecipeBook(account);
    } catch (error) {
      if (load !== accountLoad.current) return;
      if (error instanceof ApiError && error.status === 401)
        setSession({ status: "signed-out" });
      else setSession({ status: "unavailable", message: errorMessage(error) });
    }
  }
  useEffect(() => {
    function followLocation() {
      const link = readEmailLink();
      setEmailLink(link);
      const page = readAuthPage();
      setAuthRoute(page ? { page } : undefined);
      if (link) {
        accountLoad.current++;
        replacePublicHash();
        setSession((current) =>
          current.status === "reconnecting"
            ? current
            : { status: "signed-out" },
        );
      }
    }
    if (emailLink) followLocation();
    else void loadAccount();
    window.addEventListener("hashchange", followLocation);
    return () => window.removeEventListener("hashchange", followLocation);
  }, []);

  useEffect(() => {
    if (session.status !== "reconnecting") return;
    const protect = (event: BeforeUnloadEvent) => {
      if (session.hasUnsavedDraft()) protectUnsavedDraft(event);
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [session]);

  useEffect(() => {
    document.title =
      session.status === "signed-in" || screen === "home"
        ? homeTitle
        : `${authTitles[screen]} — Cookd`;
    if (session.status === "checking" || previousScreen.current === screen)
      return;
    publicMain.current?.querySelector("h1")?.focus();
    previousScreen.current = screen;
  }, [screen, session.status]);

  const showKitchen = session.status === "signed-in" && !emailLink;
  const kitchenAccount =
    session.status === "signed-in" || session.status === "reconnecting"
      ? session.account
      : undefined;

  return (
    <>
      {kitchenAccount && (
        <Activity mode={showKitchen ? "visible" : "hidden"}>
          <Kitchen
            key={kitchenAccount.id}
            account={kitchenAccount}
            visible={showKitchen}
            resumedKitchen={resumedKitchen}
            onAccountChange={updateAccount}
            onReconnect={(location, hasUnsavedDraft) =>
              reconnect(kitchenAccount, location, hasUnsavedDraft)
            }
            onSignOut={(message) => {
              if (readAuthPage()) replacePublicHash();
              setAuthRoute(undefined);
              setResumedKitchen(undefined);
              setSession({ status: "signed-out", ...message });
            }}
          />
        </Activity>
      )}
      {!showKitchen && (
        <div className="public-site">
          <header className="topbar public-header">
            {screen === "home" ? (
              <>
                <span className="wordmark">{wordmark}</span>
                <a className="text-button" href={authLinks["sign-in"]}>
                  Se connecter
                </a>
              </>
            ) : (
              <a className="wordmark" href="/" aria-label="Cookd, accueil">
                {wordmark}
              </a>
            )}
          </header>
          <main id="main" ref={publicMain}>
            {session.status === "unavailable" && (
              <ErrorNotice
                message={session.message}
                onRetry={() => void loadAccount()}
              />
            )}
            {session.status === "signed-out" && session.warning && (
              <div className="notice warning" role="alert">
                {session.warning}
              </div>
            )}
            {session.status === "signed-out" && session.notice && (
              <div className="notice" role="status">
                {session.notice}
              </div>
            )}
            {session.status === "checking" ? (
              <Loader label="Ouverture de votre cuisine" />
            ) : screen === "home" ? (
              <PublicHome />
            ) : (
              <SignIn
                emailLink={emailLink}
                page={authRoute?.page}
                initialEmail={
                  session.status === "reconnecting"
                    ? session.account.email
                    : undefined
                }
                signInNotice={authRoute?.notice}
                onSignIn={openRecipeBook}
                onShowSignIn={(notice) => {
                  replacePublicHash(authLinks["sign-in"]);
                  setEmailLink(undefined);
                  setAuthRoute({ page: "sign-in", notice });
                }}
              />
            )}
          </main>
        </div>
      )}
    </>
  );
}

function Kitchen({
  account,
  visible,
  resumedKitchen,
  onAccountChange,
  onReconnect,
  onSignOut,
}: {
  account: Account;
  visible: boolean;
  resumedKitchen?: KitchenReturn;
  onAccountChange: (account: Account) => void;
  onReconnect: (
    location: KitchenLocation,
    hasUnsavedDraft: () => boolean,
  ) => void;
  onSignOut: (message?: { warning?: string; notice?: string }) => void;
}) {
  const [expired, setExpired] = useState(false);
  const reconnecting = useRef(false);
  const timers = useCookingTimers(account.id);
  const [timerTrayOpen, setTimerTrayOpen] = useState(false);
  const [saveBarHeight, setSaveBarHeight] = useState(0);
  const [groceryFooterHeight, setGroceryFooterHeight] = useState(0);
  const request = useMemo(
    () =>
      apiClient(account.id, () => {
        if (!reconnecting.current) setExpired(true);
      }),
    [account.id],
  );
  const avatar = useAvatar(account, request);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [preferences, setPreferences] = useState<PreferenceState>();
  const [drafts, setDrafts] = useState<DraftSummary[]>();
  const draft = useRef<{ id: string; state: DraftState }>(undefined);
  const [draftLoadError, setDraftLoadError] = useState("");
  const [draftReload, setDraftReload] = useState(0);
  const [editor, setEditor] = useState<{
    form: RecipeForm;
    base: RecipeDraft["base"];
    key: number;
  }>();
  const editorKey = useRef(0);
  const [recipe, setRecipe] = useState<StoredRecipe>();
  const [recipeLoad, setRecipeLoad] = useState<{
    route: KitchenRoute;
    attempt: number;
    error?: string;
  }>();
  const [recipeReload, setRecipeReload] = useState(0);
  const [pendingFavourite, setPendingFavourite] = useState<{
    recipeId: string;
    favourite: boolean;
  }>();
  const [favouriteFailure, setFavouriteFailure] = useState<{
    recipeId: string;
    message: string;
  }>();
  const favouriteSave = useRef<Promise<StoredRecipe | undefined>>(undefined);
  const [draftState, setDraftState] = useState<AutosaveState>("saved");
  const [draftError, setDraftError] = useState("");
  const [conflicted, setConflicted] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(true);
  const running = useRef(false);
  const draftCommit = useRef<Promise<unknown> | null>(null);
  const main = useRef<HTMLElement>(null);
  const cookbookScroll = useRef(0);

  function acceptDraft(id: string, state: DraftState) {
    draft.current = { id, state };
    setDrafts((current) => {
      const remaining = (current ?? []).filter((item) => item.id !== id);
      return state.draft
        ? [{ id, title: state.draft.form.title }, ...remaining]
        : remaining;
    });
  }

  function activeDraft(id: string) {
    const current = draft.current;
    if (current?.id !== id || !current.state.draft)
      throw new ConflictError("Ce brouillon n’est plus en cours.");
    return { revision: current.state.revision, base: current.state.draft.base };
  }

  const [autosave] = useState(
    () =>
      new DraftAutosave(
        async ({ form }) => {
          const { revision, base } = activeDraft(form.id);
          const next = await request<DraftState>("draft/" + form.id, "PUT", {
            revision,
            draft: { form, base },
          });
          acceptDraft(form.id, next);
        },
        (state, failure) => {
          setDraftState(state);
          setDraftError(failure ? errorMessage(failure) : "");
          setConflicted(failure instanceof ConflictError);
        },
      ),
  );
  const navigation = useKitchenNavigation(
    () => {
      if (!editor) return true;
      if (draftCommit.current)
        return draftCommit.current.then(
          () => true,
          () => false,
        );
      if (running.current) return false;
      if (!autosave.unsaved) return true;
      return autosave.flush().then(
        () => true,
        () => false,
      );
    },
    () => {
      rememberCookbookScroll();
      setEditor(undefined);
      setNotice("");
      setError("");
      focusContent();
    },
  );
  const { route, navigate: navigateHistory } = navigation;
  const view =
    route.screen === "recipe" || route.screen === "draft"
      ? "recipes"
      : route.screen === "ingredients"
        ? "pantry"
        : route.screen;
  const cookbook = useCookbook(request, view === "recipes");
  const acceptPreferences = useCallback((fresh: PreferenceState) => {
    setPreferences((current) =>
      current && current.version > fresh.version ? current : fresh,
    );
  }, []);
  const refreshIngredientsAndPreferences = useCallback(async () => {
    const [picker, settings] = await Promise.all([
      request<Ingredient[]>("ingredients"),
      request<PreferenceState>("preferences"),
    ]);
    setIngredients(picker);
    acceptPreferences(settings);
  }, [request, acceptPreferences]);
  const loadDraft = useCallback(
    async (id: string) => {
      const [latest] = await Promise.all([
        request<DraftState>("draft/" + id),
        refreshIngredientsAndPreferences(),
      ]);
      return latest;
    },
    [request, refreshIngredientsAndPreferences],
  );
  const loadedRecipe =
    recipeLoad?.route === route && recipeLoad.attempt === recipeReload
      ? recipeLoad
      : undefined;
  const detail =
    loadedRecipe && route.screen === "recipe" && recipe?.id === route.id
      ? recipe
      : undefined;
  const recipeError = loadedRecipe?.error;
  const kitchenLoaded = drafts !== undefined;
  const kitchen = {
    ...emptyKitchen(),
    recipes:
      recipe && (detail || editor?.base?.recipeId === recipe.id)
        ? [editorRecipe(recipe)]
        : [],
    ingredients: ingredients.map(editorIngredient),
    preferences: preferences?.preferences ?? defaultPreferences(),
  };

  useEffect(() => {
    if (route.screen !== "recipe") return;
    let current = true;
    void request<StoredRecipe>("recipes/" + route.id).then(
      (value) => {
        if (!current) return;
        setRecipe((loaded) =>
          loaded?.id === value.id && loaded.version > value.version
            ? loaded
            : value,
        );
        setRecipeLoad({ route, attempt: recipeReload });
      },
      (error) => {
        if (current)
          setRecipeLoad({
            route,
            attempt: recipeReload,
            error: errorMessage(error),
          });
      },
    );
    return () => {
      current = false;
    };
  }, [request, route, recipeReload]);

  useLayoutEffect(() => {
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => {
      window.history.scrollRestoration = previous;
    };
  }, []);

  useLayoutEffect(() => {
    if (route.screen === "recipes") window.scrollTo(0, cookbookScroll.current);
  }, [route]);

  useLayoutEffect(() => {
    if (!visible || resumedKitchen?.accountId !== account.id) return;
    reconnecting.current = false;
    main.current?.focus({ preventScroll: true });
    window.scrollTo(0, resumedKitchen.scroll);
  }, [visible, resumedKitchen, account.id]);

  useEffect(() => {
    if (
      route.screen !== "draft" ||
      !kitchenLoaded ||
      editor ||
      pendingFavourite
    )
      return;
    let current = true;
    setDraftLoadError("");
    void loadDraft(route.id).then(
      (latest) => {
        if (!current || !navigation.isCurrent(route)) return;
        acceptDraft(route.id, latest);
        if (latest.draft) showDraft(latest.draft);
        else {
          navigateHistory({ screen: "recipes" }, true);
          setNotice("Ce brouillon n’est plus en cours.");
        }
      },
      (error) => {
        if (current) setDraftLoadError(errorMessage(error));
      },
    );
    return () => {
      current = false;
    };
  }, [route, kitchenLoaded, editor, pendingFavourite, draftReload, loadDraft]);

  useEffect(() => {
    if (route.screen !== "recipes" || !kitchenLoaded) return;
    let current = true;
    void request<DraftSummary[]>("draft").then(
      (latest) => {
        if (current && !running.current) setDrafts(latest);
      },
      (error) => {
        if (current && !running.current) setError(errorMessage(error));
      },
    );
    return () => {
      current = false;
    };
  }, [route, kitchenLoaded, request]);
  useEffect(() => {
    function protect(event: BeforeUnloadEvent) {
      if (autosave.unsaved) protectUnsavedDraft(event);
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

  async function action<Result>(
    work: (savedFavourite?: StoredRecipe) => Promise<Result>,
    propagate = false,
  ) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const savedFavourite =
        favouriteSave.current && (await favouriteSave.current);
      return await work(savedFavourite);
    } catch (error) {
      if (propagate) throw error;
      setError(errorMessage(error));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function loadKitchen() {
    const [picker, settings, latest] = await Promise.all([
      request<Ingredient[]>("ingredients"),
      request<PreferenceState>("preferences"),
      request<DraftSummary[]>("draft"),
    ]);
    setIngredients(picker);
    setPreferences(settings);
    setDrafts(latest);
  }

  function retryKitchen() {
    void action(async () => {
      await loadKitchen();
    });
  }

  useEffect(() => {
    // On reconnect, keep the editor's original draft revision for conflict detection.
    if (!editor) retryKitchen();
    else if (autosave.unsaved) void autosave.flush().catch(() => {});
  }, [request]);

  function showDraft(value: RecipeDraft) {
    rememberCookbookScroll();
    setEditor({ ...value, key: ++editorKey.current });
    navigation.navigate({ screen: "draft", id: value.form.id });
    focusContent();
  }

  async function begin(selected?: StoredRecipe) {
    await action(async (savedFavourite) => {
      if (!navigation.isCurrent(route)) return;
      const recipe =
        savedFavourite && savedFavourite.id === selected?.id
          ? savedFavourite
          : selected;
      const value = recipeDraftSchema.parse({
        form: recipe ? recipeToForm(editorRecipe(recipe)) : newForm(),
        base: recipe ? { recipeId: recipe.id, version: recipe.version } : null,
      });
      const id = value.form.id;
      const path = "draft/" + id;
      const current = recipe
        ? await loadDraft(id)
        : { revision: 0, draft: null };
      if (!navigation.isCurrent(route)) return;
      if (current.draft) {
        acceptDraft(id, current);
        showDraft(current.draft);
        return;
      }
      try {
        const next = await request<DraftState>(path, "PUT", {
          revision: current.revision,
          draft: value,
        });
        acceptDraft(id, next);
        if (navigation.isCurrent(route) && next.draft) showDraft(next.draft);
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
        const latest = await loadDraft(id);
        if (!navigation.isCurrent(route)) return;
        acceptDraft(id, latest);
        if (latest.draft) {
          setNotice("Un brouillon a été ouvert sur un autre appareil.");
          showDraft(latest.draft);
        } else if (recipe) {
          setRecipeReload((previous) => previous + 1);
          setNotice(
            "La recette a été actualisée. Vous pouvez l’ouvrir de nouveau.",
          );
        } else {
          setNotice("Vous pouvez maintenant créer une recette.");
        }
      }
    });
  }

  function schedule(form: RecipeForm) {
    autosave.schedule({ form, updatedAt: new Date().toISOString() });
  }

  function commitDraft<Result>(write: () => Promise<Result>) {
    const commit = autosave.cancel().then(write);
    draftCommit.current = commit;
    return commit.finally(() => {
      draftCommit.current = null;
    });
  }

  async function saveRecipe(form: RecipeForm) {
    const { revision, base } = activeDraft(form.id);
    const result = await request<{ recipe: StoredRecipe; revision: number }>(
      base ? "recipes/" + base.recipeId : "recipes",
      base ? "PUT" : "POST",
      { revision, draft: { base, form } },
    );
    acceptDraft(form.id, { revision: result.revision, draft: null });
    setRecipe(result.recipe);
    cookbook.update(result.recipe.id, result.recipe);
    return result.recipe.id;
  }

  function toggleFavourite(recipe: StoredRecipe) {
    if (running.current || favouriteSave.current) return;
    const favourite = !recipe.favourite;
    setPendingFavourite({ recipeId: recipe.id, favourite });
    setFavouriteFailure(undefined);
    favouriteSave.current = saveFavourite(recipe, favourite).finally(() => {
      favouriteSave.current = undefined;
      setPendingFavourite(undefined);
    });
  }

  async function saveFavourite(recipe: StoredRecipe, favourite: boolean) {
    try {
      const result = await request<RecipeFavouriteResult>(
        "recipes/" + recipe.id,
        "PATCH",
        {
          version: recipe.version,
          favourite,
        },
      );
      const changed = result.recipe;
      setRecipe((current) =>
        current?.id === changed.id && current.version <= changed.version
          ? changed
          : current,
      );
      cookbook.update(changed.id, changed);
      return changed;
    } catch (error) {
      if (error instanceof ConflictError && navigation.isCurrent(route))
        setRecipeReload((previous) => previous + 1);
      setFavouriteFailure({
        recipeId: recipe.id,
        message:
          error instanceof ConflictError
            ? "La recette a changé. Vérifiez son état avant de réessayer."
            : errorMessage(error),
      });
    }
  }

  function discard(id: string) {
    return commitDraft(async () => {
      const { revision } = activeDraft(id);
      acceptDraft(
        id,
        await request<DraftState>("draft/" + id, "DELETE", {
          revision,
        }),
      );
    });
  }

  async function reloadDraft() {
    await action(async () => {
      const { id } = draft.current!;
      const latest = await loadDraft(id);
      await autosave.cancel();
      acceptDraft(id, latest);
      autosave.saved();
      if (latest.draft) showDraft(latest.draft);
      else {
        setEditor(undefined);
        navigation.navigate({ screen: "recipes" }, true);
      }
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
    acceptIngredient(saved);
    return saved;
  }

  function acceptIngredient(saved: Ingredient) {
    setIngredients((list) =>
      [...list.filter((item) => item.id !== saved.id), saved].sort((a, b) =>
        a.name.localeCompare(b.name, "fr-CA"),
      ),
    );
  }

  async function deleteIngredient(ingredient: Ingredient) {
    await request("ingredients/" + ingredient.id, "DELETE", {
      version: ingredient.version,
    });
    setIngredients((list) => list.filter(({ id }) => id !== ingredient.id));
  }

  const update: Update = async (change) => {
    const changes = change(kitchen);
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

  async function resolvePasteIngredients(proposed: EditorIngredient[]) {
    const resolved = await action(async () => {
      const saved = await request<Ingredient[]>(
        "ingredients/paste",
        "POST",
        proposed,
      );
      setIngredients((list) => {
        const byId = new Map(list.map((item) => [item.id, item]));
        for (const item of saved) byId.set(item.id, item);
        return [...byId.values()].sort((a, b) =>
          a.name.localeCompare(b.name, "fr-CA"),
        );
      });
      return saved.map(editorIngredient);
    }, true);
    if (!resolved)
      throw new Error("Attendez la fin de l’enregistrement en cours.");
    return resolved;
  }

  function open(id: string) {
    openRoute({ screen: "recipe", id });
  }

  function rememberCookbookScroll() {
    if (route.screen === "recipes") cookbookScroll.current = window.scrollY;
  }

  function openRoute(next: KitchenRoute) {
    if (next.screen !== "recipes") rememberCookbookScroll();
    navigation.navigate(next);
    setNotice("");
    setError("");
    focusContent();
  }

  function navigate(next: KitchenView) {
    openRoute({ screen: next });
  }

  function focusContent() {
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }

  function showIngredients(show: boolean) {
    openRoute({ screen: show ? "ingredients" : "pantry" });
  }

  function signOut() {
    void action(async () => {
      const result = await request<{ revoked: false } | undefined>(
        "auth/sign-out",
        "POST",
        {},
      );
      navigation.navigate({ screen: "recipes" }, true);
      onSignOut({
        warning:
          result?.revoked === false
            ? "Vous êtes déconnecté de ce navigateur, mais la fermeture de la session auprès du service de connexion n’a pas pu être confirmée."
            : undefined,
      });
    });
  }

  async function deleteAccount(confirmation: string) {
    await action(async () => {
      await request("me", "DELETE", { confirmation });
      groceryBrowserStorage(account.id).clear();
      timers.clear();
      navigation.navigate({ screen: "recipes" }, true);
      onSignOut({ notice: "Votre compte a été supprimé." });
    }, true);
  }

  function redirectToLogin() {
    reconnecting.current = true;
    setExpired(false);
    onReconnect(navigation.location(), () => autosave.unsaved);
  }

  return (
    <DialogAnnouncementContext.Provider
      value={{
        message: timers.announcement,
        id: timers.announcementId,
        visible: timers.announceCompletion,
      }}
    >
      <a
        className="skip-link"
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          focusContent();
        }}
      >
        Aller au contenu
      </a>
      <header className="topbar kitchen-header">
        {editor ? (
          <span className="wordmark">{wordmark}</span>
        ) : (
          <button
            className="wordmark"
            aria-label="Cookd – Mes recettes"
            disabled={busy}
            onClick={() => navigate("recipes")}
          >
            {wordmark}
          </button>
        )}
        {!editor && (
          <>
            <nav aria-label="Navigation principale">
              {kitchenViews.map(([name, label]) => (
                <button
                  key={name}
                  aria-current={view === name ? "page" : undefined}
                  disabled={busy}
                  onClick={() => navigate(name)}
                >
                  {label}
                </button>
              ))}
            </nav>
            <ProfileMenu
              account={account}
              avatar={avatar}
              busy={busy}
              active={view === "settings"}
              onProfile={() => navigate("settings")}
              onSignOut={signOut}
            />
          </>
        )}
      </header>
      <main id={visible ? "main" : undefined} ref={main} tabIndex={-1}>
        {kitchenLoaded &&
          route.screen !== "recipes" &&
          error !== recipeError && <ErrorNotice message={error} />}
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
              className="ghost-button"
              disabled={busy}
              onClick={() => void reloadDraft()}
            >
              Remplacer ma saisie par la dernière copie
            </button>
          </div>
        )}
        {!kitchenLoaded && route.screen !== "recipes" && !recipeError ? (
          <>
            {route.screen === "recipe" && (
              <button
                className="text-button back"
                onClick={() => navigate("recipes")}
              >
                ← Toutes les recettes
              </button>
            )}
            {busy ? (
              <Loader
                label={
                  route.screen === "recipe"
                    ? "Ouverture de la recette"
                    : "Chargement de votre cuisine"
                }
              />
            ) : (
              <ErrorNotice
                message={error || "Impossible de charger votre cuisine."}
                onRetry={retryKitchen}
              />
            )}
          </>
        ) : route.screen === "draft" && !editor ? (
          <>
            <button
              className="text-button back"
              onClick={() => navigate("recipes")}
            >
              ← Toutes les recettes
            </button>
            {draftLoadError ? (
              <ErrorNotice
                message={draftLoadError}
                onRetry={() => setDraftReload((previous) => previous + 1)}
              />
            ) : (
              <Loader label="Ouverture du brouillon" />
            )}
          </>
        ) : editor ? (
          <RecipeEditor
            key={editor.key}
            initial={editor.form}
            kitchen={kitchen}
            update={update}
            resolvePasteIngredients={resolvePasteIngredients}
            flush={() => autosave.flush()}
            leaving={navigation.leaving}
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
            onSaveBarHeightChange={setSaveBarHeight}
            recipeActions={{
              editing: !!editor.base,
              save: (currentForm) =>
                commitDraft(() => saveRecipe(currentForm())),
              discard: () => discard(editor.form.id),
            }}
            onClose={(message, recipeId) => {
              if (!navigation.isCurrent(route)) return;
              setEditor(undefined);
              navigation.navigate(
                recipeId
                  ? { screen: "recipe", id: recipeId }
                  : { screen: "recipes" },
                true,
              );
              setNotice(message);
              focusContent();
            }}
          />
        ) : route.screen === "recipe" && (!detail || recipeError) ? (
          <>
            <button
              className="text-button back"
              onClick={() => navigate("recipes")}
            >
              ← Toutes les recettes
            </button>
            {recipeError ? (
              <ErrorNotice
                message={recipeError}
                onRetry={() => setRecipeReload((previous) => previous + 1)}
              />
            ) : (
              <Loader label="Ouverture de la recette" />
            )}
          </>
        ) : view === "recipes" ? (
          detail ? (
            <RecipeDetails
              key={detail.id}
              recipe={detail}
              kitchen={kitchen}
              busy={busy}
              back={() => navigate("recipes")}
              edit={() => void begin(detail)}
              hasDraft={drafts?.some(({ id }) => id === detail.id) ?? false}
              favourite={
                pendingFavourite?.recipeId === detail.id
                  ? pendingFavourite.favourite
                  : detail.favourite
              }
              favouriteSaving={!!pendingFavourite}
              favouriteError={
                favouriteFailure?.recipeId === detail.id
                  ? favouriteFailure.message
                  : undefined
              }
              toggleFavourite={() => toggleFavourite(detail)}
              reload={() => setRecipeReload((previous) => previous + 1)}
              request={request}
              update={update}
              activeTimerSources={timers.activeSources}
              startTimer={(timer) => {
                void timers.start(timer).then((existing) => {
                  if (existing) setTimerTrayOpen(true);
                });
              }}
              saveSession={(session, version) =>
                action(
                  () => saveCookingSession(request, session, version),
                  true,
                )
              }
              remove={() =>
                action(async (savedFavourite) => {
                  await request("recipes/" + detail.id, "DELETE", {
                    version:
                      savedFavourite?.id === detail.id
                        ? savedFavourite.version
                        : detail.version,
                  });
                  cookbook.update(detail.id);
                  if (navigation.isCurrent(route)) {
                    navigation.navigate({ screen: "recipes" }, true);
                    setNotice("Recette supprimée.");
                    focusContent();
                  }
                }, true)
              }
            />
          ) : (
            <RecipeBook
              page={cookbook.page}
              kitchen={kitchen}
              actionError={error}
              pageError={cookbook.error}
              retryPage={cookbook.retry}
              retryKitchen={retryKitchen}
              pending={cookbook.pending}
              loadingFirstPage={cookbook.loadingFirstPage}
              drafts={drafts ?? []}
              busy={busy && kitchenLoaded}
              recipeActionsDisabled={busy || !kitchenLoaded}
              query={cookbook.query}
              setQuery={cookbook.setQuery}
              favourites={cookbook.favourites}
              setFavourites={cookbook.setFavourites}
              newRecipe={() => void begin()}
              resume={(id) => openRoute({ screen: "draft", id })}
              open={(id) => void open(id)}
            />
          )
        ) : view === "pantry" ? (
          route.screen === "ingredients" ? (
            <IngredientManagement
              ingredients={ingredients}
              busy={busy}
              back={() => showIngredients(false)}
              saveIngredient={saveIngredient}
              deleteIngredient={deleteIngredient}
            />
          ) : (
            <PantrySection
              request={request}
              manage={() => showIngredients(true)}
              acceptIngredients={setIngredients}
              acceptIngredient={acceptIngredient}
              preferences={kitchen.preferences}
            />
          )
        ) : view === "shopping" ? (
          <div className="cookbook grocery-page">
            <SavedGroceries
              accountId={account.id}
              request={request}
              ingredients={ingredients}
              preferences={kitchen.preferences}
              saveIngredient={saveIngredient}
              acceptIngredient={acceptIngredient}
              refreshIngredients={refreshIngredientsAndPreferences}
              acceptPreferences={acceptPreferences}
              onFooterHeightChange={setGroceryFooterHeight}
            />
          </div>
        ) : (
          <div className="cookbook kitchen-settings">
            <div className="cookbook-heading cookbook-page-heading">
              <h1>Ma cuisine</h1>
            </div>
            <div className="form-stack">
              <AccountProfile
                account={account}
                avatar={avatar}
                request={request}
                onChange={onAccountChange}
              />
              <DisplaySettings kitchen={kitchen} update={update} />
            </div>
            <AccountDeletion busy={busy} onDelete={deleteAccount} />
          </div>
        )}
        <CookingTimerTray
          open={timerTrayOpen}
          setOpen={setTimerTrayOpen}
          timers={timers.timers}
          announcement={timers.announcement}
          announcementId={timers.announcementId}
          update={timers.update}
          saveBarHeight={editor ? saveBarHeight : groceryFooterHeight}
          onEmptyClose={() => main.current?.focus({ preventScroll: true })}
        />
        {expired && (
          <Modal
            title="Session expirée"
            className="session-expired-dialog"
            onClose={redirectToLogin}
          >
            <SignIn
              account={account}
              onSignIn={(updated) => {
                onAccountChange(updated);
                setExpired(false);
              }}
            />
          </Modal>
        )}
      </main>
    </DialogAnnouncementContext.Provider>
  );
}
