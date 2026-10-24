import { useState } from "react";
import { useKitchen } from "./storage/useKitchen";
import { usePwa } from "./pwa";
import { type RecipeForm, newForm } from "./domain/model";
import { Library } from "./ui/Library";
import { RecipeEditor } from "./ui/RecipeEditor";
import { Pantry } from "./ui/Pantry";
import { Plan } from "./ui/Plan";
import { Settings } from "./ui/Settings";
export default function App() {
  const { kitchen, error, pending, update, flush } = useKitchen(),
    pwa = usePwa();
  const [view, setView] = useState("recipes"),
    [editor, setEditor] = useState<RecipeForm | null>(null),
    [notice, setNotice] = useState(""),
    [requestedRecipe, setRequestedRecipe] = useState<string | null>(null);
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
  if (!kitchen)
    return (
      <main className="loading">
        <a className="wordmark">
          cookd<span>✳</span>
        </a>
        <h1>
          {error
            ? "Impossible d’ouvrir votre cuisine."
            : "Ouverture de votre cuisine…"}
        </h1>
        <p>{error || "Vos recettes restent sur cet appareil."}</p>
        {error && (
          <>
            <p>
              Rien n’a été effacé. Fermez les autres fenêtres de Cookd et
              réessayez. Votre navigateur doit permettre le stockage local.
            </p>
            <button className="primary" onClick={() => location.reload()}>
              Réessayer
            </button>
          </>
        )}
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
        <span
          className={`offline-status ${pwa.ready ? "ready" : ""}`}
          role="status"
        >
          {pwa.ready
            ? "● Prêt hors ligne"
            : pwa.message.startsWith("Préparation")
              ? "○ Préparation hors ligne"
              : "○ Hors ligne non prêt"}
          {!pwa.online ? " · hors ligne" : ""}
        </span>
      </header>
      <main id="main">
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
        {pwa.waiting && (
          <div className="draft-banner">
            <p>
              Une mise à jour de Cookd est prête. Vos données enregistrées
              restent sur cet appareil.
            </p>
            <button
              className="secondary"
              disabled={!!pending || !!error}
              onClick={() => void pwa.apply(flush)}
            >
              Enregistrer et mettre à jour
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
          <Settings kitchen={kitchen} update={update} pwa={pwa} flush={flush} />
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
