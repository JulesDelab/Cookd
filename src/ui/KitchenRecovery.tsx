import { useState } from "react";
import { type RecipeRecovery } from "../domain/recovery";
import { errorMessage } from "../messages";
import { download, ErrorText, Modal } from "./common";

export function KitchenRecovery({
  error,
  recover,
  reset,
}: {
  error: string;
  recover: () => Promise<RecipeRecovery>;
  reset: () => Promise<void>;
}) {
  const [recovery, setRecovery] = useState<RecipeRecovery | null>(null);
  const [recoveryError, setRecoveryError] = useState("");
  const [resetError, setResetError] = useState("");
  const [reading, setReading] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirm, setConfirm] = useState(false);
  async function read() {
    setReading(true);
    setRecoveryError("");
    setRecovery(null);
    try {
      setRecovery(await recover());
    } catch (e) {
      setRecoveryError(
        `La récupération est indisponible : Cookd ne peut pas lire le stockage de ce navigateur. ${errorMessage(e)}`,
      );
    } finally {
      setReading(false);
    }
  }
  async function erase() {
    setResetting(true);
    setResetError("");
    try {
      await reset();
    } catch (e) {
      setResetError(
        `La cuisine n’a pas pu être réinitialisée. ${errorMessage(e)}`,
      );
      setResetting(false);
    }
  }
  return (
    <main className="loading recovery-screen">
      <span className="wordmark">
        cookd<span>✳</span>
      </span>
      <h1>Impossible d’ouvrir votre cuisine.</h1>
      <p>
        Cookd ne peut pas ouvrir les données enregistrées dans ce navigateur.
        Rien n’a été supprimé ni réinitialisé.
      </p>
      <p className="notice" role="alert">
        {error}
      </p>
      <section className="paper form-stack" aria-labelledby="recover-heading">
        <h2 id="recover-heading">Gardez ce qui peut être lu</h2>
        <p>
          Récupérez vos recettes et vos brouillons lisibles en fichiers texte,
          un par un. Chaque recette est examinée séparément. Les informations
          manquantes sont signalées dans le fichier.
        </p>
        <button
          className="primary"
          disabled={reading || resetting}
          onClick={() => void read()}
        >
          {reading ? "Lecture des recettes…" : "Récupérer mes recettes"}
        </button>
        <ErrorText>{recoveryError}</ErrorText>
        {recovery && (
          <div
            className="form-stack"
            role="region"
            aria-label="Recettes récupérables"
          >
            <p role="status">
              {recovery.recipes.length
                ? `${recovery.recipes.length} fichier(s) texte disponible(s). Les données enregistrées n’ont pas été modifiées.`
                : "Aucune recette lisible n’a été trouvée dans les données accessibles."}
            </p>
            {recovery.skipped > 0 && (
              <p>
                {recovery.skipped} élément(s) n’ont pas assez d’informations
                lisibles pour créer un fichier.
              </p>
            )}
            {recovery.recipes.map((recipe) => (
              <article className="recovery-recipe" key={recipe.key}>
                <h3>{recipe.title}</h3>
                {recipe.draft && <p className="small muted">Brouillon</p>}
                <button
                  className="secondary"
                  disabled={resetting}
                  onClick={() => {
                    try {
                      download(
                        recipe.filename,
                        recipe.text,
                        "text/plain;charset=utf-8",
                      );
                    } catch (e) {
                      setRecoveryError(
                        `Le fichier texte n’a pas pu être téléchargé. ${errorMessage(e)}`,
                      );
                    }
                  }}
                  aria-label={`Télécharger ${recipe.title} (.txt)`}
                >
                  Télécharger la recette (.txt)
                </button>
              </article>
            ))}
            <p className="small muted">
              Les fichiers texte vous permettent de garder et de relire vos
              recettes. Ils ne sont pas restaurés automatiquement dans Cookd.
            </p>
          </div>
        )}
      </section>
      <section className="paper form-stack" aria-labelledby="reset-heading">
        <h2 id="reset-heading">Recommencer avec une cuisine vide</h2>
        <p>
          La réinitialisation efface les données locales de Cookd dans ce
          navigateur. Vous pouvez choisir de récupérer des recettes avant de
          continuer.
        </p>
        <button
          className="secondary danger"
          disabled={reading || resetting}
          onClick={() => {
            setResetError("");
            setConfirm(true);
          }}
        >
          Réinitialiser ma cuisine
        </button>
      </section>
      <p>
        Si le navigateur bloque le stockage, vérifiez ses autorisations et
        fermez les autres fenêtres de Cookd avant de réessayer.
      </p>
      <button
        className="secondary"
        disabled={reading || resetting}
        onClick={() => location.reload()}
      >
        Réessayer l’ouverture
      </button>
      {confirm && (
        <Modal
          title="Réinitialiser ma cuisine ?"
          onClose={() => {
            if (!resetting) setConfirm(false);
          }}
        >
          <div className="form-stack">
            <p>
              Cette action effacera définitivement les recettes, les brouillons,
              le garde-manger, les sessions et les réglages de Cookd dans ce
              navigateur.
            </p>
            <p>
              Une cuisine vide s’ouvrira avec les réglages par défaut. Le
              téléchargement des recettes est facultatif. Cette action est
              irréversible.
            </p>
            <ErrorText>{resetError}</ErrorText>
            <div className="actions">
              <button
                className="secondary"
                data-autofocus
                disabled={resetting}
                onClick={() => setConfirm(false)}
              >
                Annuler
              </button>
              <button
                className="danger-button"
                disabled={resetting}
                onClick={() => void erase()}
              >
                {resetting
                  ? "Réinitialisation…"
                  : "Effacer ma cuisine et recommencer"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </main>
  );
}
