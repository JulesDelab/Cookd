import type { Update } from "../storage/changes";
import { useState } from "react";
import { errorMessage } from "../messages";
import {
  type Kitchen,
  type Ingredient,
  label,
  unitLabel,
  displayNumber,
} from "../domain/model";
import {
  readBackup,
  fullBackup,
  importChoices,
  applyImport,
  type Backup,
} from "../domain/backup";
import { download, ErrorText } from "./common";
import { DisplaySettings } from "./DisplaySettings";
import { DATA_VERSION } from "../version";
import { changesBetween } from "../storage/changes";
const definition = (i: Ingredient) =>
  `${label(i)} · unité par défaut : ${unitLabel(i.defaultUnit)}${i.packageAmount != null ? ` · emballage habituel : ${displayNumber(i.packageAmount)} ${unitLabel(i.defaultUnit, i.packageAmount)}` : ""}`;
export function Settings({
  kitchen,
  update,
}: {
  kitchen: Kitchen;
  update: Update;
}) {
  const [backup, setBackup] = useState<Backup | null>(null),
    [previewRevision, setPreviewRevision] = useState(kitchen.revision),
    [choices, setChoices] = useState<Record<string, string>>({}),
    [mode, setMode] = useState<"" | "merge" | "replace">(""),
    [recipeMode, setRecipeMode] = useState<"keep" | "copy">("keep"),
    [reviewed, setReviewed] = useState(false),
    [replacement, setReplacement] = useState(""),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function read(file?: File) {
    if (!file) return;
    setError("");
    setMessage("");
    setBackup(null);
    setBusy(true);
    try {
      const b = await readBackup(file);
      setBackup(b);
      setPreviewRevision(kitchen.revision);
      // A full restore doesn't need a comparison of every pair of ingredients.
      const single = b.format === "cookd-recipe";
      setChoices(single ? importChoices(kitchen, b.data) : {});
      setMode(single ? "merge" : "");
      setRecipeMode("keep");
      setReviewed(false);
      setReplacement("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (!backup || !mode) return;
    setError("");
    if (mode === "replace" && replacement !== "REMPLACER") {
      setError("Tapez REMPLACER pour confirmer la restauration complète.");
      return;
    }
    if (mode === "merge" && !reviewed) {
      setError(
        "Vérifiez les correspondances entre ingrédients, puis confirmez la fusion.",
      );
      return;
    }
    setBusy(true);
    try {
      await update((k) => {
        const next = applyImport(
          k,
          backup,
          mode,
          choices,
          recipeMode,
          previewRevision,
        );
        return mode === "replace" ? { replace: next } : changesBetween(k, next);
      });
      setBackup(null);
      setMessage(
        "Importation terminée. Toutes les données ont été enregistrées ensemble.",
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">SUR VOTRE APPAREIL. ENTRE VOS MAINS.</span>
          <h1>Ma cuisine</h1>
          <p>
            Vos sauvegardes, votre affichage et vos mesures, sur cet appareil.
          </p>
        </div>
      </div>
      <div className="settings-grid">
        <DisplaySettings kitchen={kitchen} update={update} />
        <section className="paper form-stack">
          <h2>Gardez une copie</h2>
          <p>
            Vos recettes restent enregistrées après la fermeture du navigateur.
            Effacer les données du site supprime votre cuisine. Chaque appareil
            et navigateur a sa propre cuisine, sans synchronisation. Exportez
            une sauvegarde régulièrement, surtout avant de changer de navigateur
            ou de téléphone.
          </p>
          <button
            className="primary"
            onClick={() =>
              download(
                "cookd-kitchen.json",
                JSON.stringify(fullBackup(kitchen), null, 2),
              )
            }
          >
            Exporter toute la cuisine ↓
          </button>
          <p className="small muted">
            Comprend vos recettes, ingrédients, provisions, repas planifiés,
            préférences et brouillon en cours. Les fichiers restent sur votre
            appareil tant que vous ne les partagez pas.
          </p>
          <label>
            Importer un fichier de cuisine ou de recette
            <span className="file-picker">
              <span aria-hidden="true">Choisir un fichier JSON</span>
              <input
                type="file"
                disabled={busy}
                accept=".json,application/json"
                onChange={(e) => {
                  void read(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </span>
          </label>
          <ErrorText>{error}</ErrorText>
          <p role="status" className="success">
            {busy && !backup ? "Lecture de la sauvegarde…" : message}
          </p>
          {backup && (
            <div className="import-preview form-stack">
              <h3>Vérifier avant d’importer</h3>
              <p>
                {backup.data.recipes.length} recette(s),{" "}
                {backup.data.ingredients.length} ingrédient(s). Rien n’a encore
                changé.
              </p>
              <label>
                Mode d’importation
                <select
                  value={mode}
                  onChange={(e) => {
                    const next = e.target.value as typeof mode;
                    if (next === "merge")
                      setChoices(importChoices(kitchen, backup.data));
                    setMode(next);
                    setReviewed(false);
                    setReplacement("");
                  }}
                >
                  {!mode && (
                    <option value="" disabled>
                      Choisir une action
                    </option>
                  )}
                  <option value="merge">
                    Fusionner les recettes avec ma cuisine
                  </option>
                  {backup.format === "cookd-kitchen" && (
                    <option value="replace">
                      Remplacer ma cuisine par la sauvegarde complète
                    </option>
                  )}
                </select>
              </label>
              {mode === "merge" ? (
                <>
                  <p className="small">
                    La fusion conserve vos provisions, vos repas planifiés, vos
                    préférences et votre brouillon en cours. Vous pouvez garder
                    ou copier les recettes reconnues comme identiques. Deux
                    recettes portant le même nom restent distinctes.
                  </p>
                  <label>
                    Recettes déjà présentes
                    <select
                      value={recipeMode}
                      onChange={(e) =>
                        setRecipeMode(e.target.value as typeof recipeMode)
                      }
                    >
                      <option value="keep">
                        Conserver ma recette actuelle
                      </option>
                      <option value="copy">Importer une nouvelle copie</option>
                    </select>
                  </label>
                  {backup.data.ingredients.map((i) => (
                    <div className="import-ingredient" key={i.id}>
                      <p>
                        <strong>À importer :</strong> {definition(i)}
                      </p>
                      <label>
                        Associer cet ingrédient à
                        <select
                          value={choices[i.id]}
                          onChange={(e) => {
                            setChoices({ ...choices, [i.id]: e.target.value });
                            setReviewed(false);
                          }}
                        >
                          <option value="">
                            Choisir une correspondance — doublon possible
                          </option>
                          <option value="new">
                            Un nouvel ingrédient distinct
                          </option>
                          {kitchen.ingredients.map((e) => (
                            <option value={e.id} key={e.id}>
                              {label(e)}
                            </option>
                          ))}
                        </select>
                      </label>
                      {kitchen.ingredients.find(
                        (e) => e.id === choices[i.id],
                      ) && (
                        <p className="small">
                          Définition actuelle conservée :{" "}
                          {definition(
                            kitchen.ingredients.find(
                              (e) => e.id === choices[i.id],
                            )!,
                          )}
                        </p>
                      )}
                    </div>
                  ))}
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={reviewed}
                      onChange={(e) => setReviewed(e.target.checked)}
                    />
                    J’ai vérifié les correspondances et les conversions. Les
                    quantités importées utiliseront les conversions des
                    ingrédients choisis.
                  </label>
                </>
              ) : mode === "replace" ? (
                <div className="notice warning">
                  <p>
                    Cette opération remplace vos recettes, ingrédients,
                    provisions, réglages et brouillon en cours. Exportez d’abord
                    votre cuisine actuelle pour en garder une copie.
                  </p>
                  <label>
                    Tapez REMPLACER pour restaurer cette sauvegarde
                    <input
                      value={replacement}
                      onChange={(e) => setReplacement(e.target.value)}
                    />
                  </label>
                </div>
              ) : null}
              <div className="actions">
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => setBackup(null)}
                >
                  Annuler l’importation
                </button>
                <button
                  className="primary"
                  disabled={busy || !mode}
                  onClick={() => void apply()}
                >
                  {busy ? "Importation…" : "Importer"}
                </button>
              </div>
            </div>
          )}
        </section>
        <div className="form-stack">
          <section className="paper">
            <h2>Un livre de recettes bien à vous</h2>
            <p className="muted">
              Les exports et les imports utilisent uniquement le format de
              version {DATA_VERSION}. Conservez vos exports JSON dans un endroit
              de votre choix.
            </p>
          </section>
        </div>
      </div>
    </>
  );
}
