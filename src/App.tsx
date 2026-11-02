import { useState } from "react";
import { createRecipeInformationCache } from "./domain/recipeInformation";
import { useKitchen } from "./storage/useKitchen";
import { type RecipeForm, newForm } from "./domain/model";
import { Library } from "./ui/Library";
import { RecipeEditor } from "./ui/RecipeEditor";
import { Pantry } from "./ui/Pantry";
import { Plan } from "./ui/Plan";
import { Settings } from "./ui/Settings";
import { KitchenInitializationNotice } from "./ui/KitchenInitializationNotice";
import { KitchenRecovery } from "./ui/KitchenRecovery";
export default function App() {
  const {
    kitchen,
    initializationNotice,
    dismissInitializationNotice,
    error,
    pending,
    update,
    flush,
    recover,
    reset,
  } = useKitchen();
  const [view, setView] = useState("recipes"),
    [editor, setEditor] = useState<RecipeForm | null>(null),
    [notice, setNotice] = useState(""),
    [requestedRecipe, setRequestedRecipe] = useState<string | null>(null);
  const [informationForRecipes] = useState(createRecipeInformationCache);
  async function edit(form: RecipeForm) {
    if (kitchen?.draft) {
      setEditor(kitchen.draft.form);
      setNotice(
        kitchen.draft.form.id === form.id
          ? "Vos modifications en cours ont été récupérées."
          : "Vous avez une recette en cours. Enregistrez-la comme brouillon avant d’en commencer une autre.",
      );
      return;
    }
    try {
      await update((k) => {
        k.draft = { form, updatedAt: new Date().toISOString() };
      });
      setEditor(form);
      setNotice("");
    } catch {
      /* Global error shown. */
    }
  }
  if (!kitchen && error)
    return <KitchenRecovery error={error} recover={recover} reset={reset} />;
  if (!kitchen)
    return (
      <main className="loading">
        <a className="wordmark">
          cookd<span>✳</span>
        </a>
        <h1>Ouverture de votre cuisine…</h1>
        <p>Vos recettes restent sur cet appareil.</p>
      </main>
    );
  return (
    <>
      <a className="skip-link" href="#main">
        Aller au contenu
      </a>
      <header className="topbar">
        <button
          className="wordmark"
          aria-label="Livre de recettes Cookd"
          onClick={() => {
            if (editor) {
              setNotice(
                "Utilisez le bouton « Mes recettes » du formulaire pour quitter en conservant votre brouillon.",
              );
              return;
            }
            setRequestedRecipe(null);
            setView("recipes");
          }}
        >
          cookd<span>✳</span>
        </button>
        {!editor && (
          <nav aria-label="Navigation principale">
            {[
              ["recipes", "Recettes"],
              ["plan", "Repas et épicerie"],
              ["pantry", "Garde-manger"],
              ["settings", "Ma cuisine"],
            ].map(([key, name]) => (
              <button
                key={key}
                aria-current={view === key ? "page" : undefined}
                onClick={() => {
                  setView(key);
                  setRequestedRecipe(null);
                  setNotice("");
                }}
              >
                {name}
              </button>
            ))}
          </nav>
        )}
      </header>
      <main id="main">
        {initializationNotice && (
          <KitchenInitializationNotice
            notice={initializationNotice}
            onDismiss={() => void dismissInitializationNotice()}
          />
        )}
        {error && (
          <div className="notice warning" role="alert">
            <strong>Non enregistré.</strong> {error} Gardez cette fenêtre
            ouverte si vous avez des modifications en cours.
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
        {editor ? (
          <RecipeEditor
            key={editor.id}
            initial={editor}
            kitchen={kitchen}
            update={update}
            flush={flush}
            pending={pending}
            onClose={(message) => {
              setEditor(null);
              setView("recipes");
              setNotice(message);
            }}
          />
        ) : view === "recipes" ? (
          <Library
            key={requestedRecipe || "library"}
            initialRecipe={requestedRecipe}
            informationForRecipes={informationForRecipes}
            kitchen={kitchen}
            update={update}
            onAdd={() => {
              if (kitchen.draft) setEditor(kitchen.draft.form);
              else void edit(newForm());
            }}
            onEdit={(f) => void edit(f)}
            onResume={() => kitchen.draft && setEditor(kitchen.draft.form)}
          />
        ) : view === "plan" ? (
          <Plan
            kitchen={kitchen}
            update={update}
            onRecipes={() => {
              setRequestedRecipe(null);
              setView("recipes");
            }}
          />
        ) : view === "pantry" ? (
          <Pantry
            kitchen={kitchen}
            update={update}
            onRecipe={(id) => {
              setRequestedRecipe(id);
              setView("recipes");
            }}
          />
        ) : (
          <Settings kitchen={kitchen} update={update} />
        )}
        <footer>
          <span className="wordmark">
            cookd<span>✳</span>
          </span>
          <p>Moins de gaspillage. Plus de fait maison.</p>
          <small>
            {pending
              ? "Enregistrement sur cet appareil…"
              : "Votre cuisine reste avec vous."}
          </small>
        </footer>
      </main>
    </>
  );
}
