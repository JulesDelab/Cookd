import { useEffect, useState } from "react";
import { errorMessage } from "../messages";
import {
  type Kitchen,
  type Ingredient,
  label,
  parseAmount,
  unitLabel,
  displayNumber,
} from "../domain/model";
import {
  parseBackup,
  fullBackup,
  importChoices,
  applyImport,
  type Backup,
} from "../domain/backup";
import { download, ErrorText } from "./common";
import { installationHelp, type usePwa } from "../pwa";
const definition = (i: Ingredient) =>
  `${label(i)}${i.aliases.length ? ` · autres noms : ${i.aliases.join(", ")}` : ""}${i.pieceWeightG ? ` · une unité = ${displayNumber(i.pieceWeightG)} g` : ""}${i.purchasePackage ? ` · ${i.purchasePackage.label} : ${i.purchasePackage.usableContent ? `${displayNumber(i.purchasePackage.usableContent.amount)} ${unitLabel(i.purchasePackage.usableContent.unit)} utilisables (${i.purchasePackage.basis === "drained" ? "égouttés" : i.purchasePackage.basis === "net" ? "contenu net" : "contenu utilisable"})` : "contenu utilisable inconnu"}` : ""}`;
export function Settings({
  kitchen,
  update,
  pwa,
  flush,
}: {
  kitchen: Kitchen;
  update: (f: (k: Kitchen) => Kitchen | void) => Promise<void>;
  pwa: ReturnType<typeof usePwa>;
  flush: () => Promise<void>;
}) {
  const [backup, setBackup] = useState<Backup | null>(null),
    [previewRevision, setPreviewRevision] = useState(kitchen.revision),
    [choices, setChoices] = useState<Record<string, string>>({}),
    [mode, setMode] = useState<"merge" | "replace">("merge"),
    [recipeMode, setRecipeMode] = useState<"keep" | "copy">("keep"),
    [reviewed, setReviewed] = useState(false),
    [replacement, setReplacement] = useState(""),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [measures, setMeasures] = useState(
      Object.fromEntries(
        Object.entries(kitchen.preferences.measures).map(([k, v]) => [
          k,
          v?.toString() || "",
        ]),
      ),
    ),
    [measureError, setMeasureError] = useState("");
  useEffect(() => {
    setMeasures(
      Object.fromEntries(
        Object.entries(kitchen.preferences.measures).map(([k, v]) => [
          k,
          v?.toString() || "",
        ]),
      ),
    );
  }, [
    kitchen.preferences.measures.cup,
    kitchen.preferences.measures.tbsp,
    kitchen.preferences.measures.tsp,
  ]);
  async function read(file?: File) {
    if (!file) return;
    setError("");
    setMessage("");
    setBackup(null);
    try {
      if (file.size > 20_000_000)
        throw new Error("Choisissez une sauvegarde de moins de 20 Mo.");
      const b = parseBackup(await file.text());
      setBackup(b);
      setPreviewRevision(kitchen.revision);
      setChoices(importChoices(kitchen, b.data));
      setMode("merge");
      setReviewed(false);
      setReplacement("");
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  async function apply() {
    if (!backup) return;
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
      await update((k) =>
        applyImport(k, backup, mode, choices, recipeMode, previewRevision),
      );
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
  async function saveMeasures() {
    setMeasureError("");
    const values = {
      cup: parseAmount(measures.cup),
      tbsp: parseAmount(measures.tbsp),
      tsp: parseAmount(measures.tsp),
    };
    if (
      Object.entries(measures).some(
        ([key, value]) => value.trim() && !values[key as keyof typeof values],
      )
    ) {
      setMeasureError(
        "Entrez des quantités en millilitres supérieures à zéro, ou laissez la mesure non définie.",
      );
      return;
    }
    try {
      await update((k) => {
        k.preferences.measures = values;
        k.checked = [];
      });
      setMessage("Mesures enregistrées.");
    } catch (e) {
      setMeasureError(errorMessage(e));
    }
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">SUR VOTRE APPAREIL. ENTRE VOS MAINS.</span>
          <h1>Ma cuisine</h1>
          <p>Vos sauvegardes, vos mesures et l’utilisation hors ligne.</p>
        </div>
      </div>
      <div className="settings-grid">
        <section className="paper form-stack">
          <h2>Gardez une copie</h2>
          <p>
            Les données du navigateur peuvent être effacées par votre appareil.
            Exportez une sauvegarde régulièrement, surtout avant de changer de
            navigateur ou de téléphone.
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
            {message}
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
                  onChange={(e) => setMode(e.target.value as typeof mode)}
                >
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
                          {kitchen.ingredients
                            .filter((e) => e.form === i.form)
                            .map((e) => (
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
                    quantités importées conserveront leurs définitions; les
                    formats locaux restent les formats préférés.
                  </label>
                </>
              ) : (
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
              )}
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
                  disabled={busy}
                  onClick={() => void apply()}
                >
                  {busy ? "Importation…" : "Importer"}
                </button>
              </div>
            </div>
          )}
        </section>
        <div className="form-stack">
          <section className="paper form-stack">
            <h2>Chez vous, même hors ligne</h2>
            <p className="status-pill">
              {pwa.ready ? "● Prêt à utiliser hors ligne" : pwa.message}
            </p>
            <p>{installationHelp()}</p>
            {pwa.installable && (
              <button className="primary" onClick={() => void pwa.install()}>
                Installer l’application
              </button>
            )}
            <p className="small muted">
              Pour installer Cookd sur un téléphone, il faut un lien vers
              l’application hébergée en HTTPS. Un fichier ZIP ne permet pas de
              l’installer sur un téléphone. Cookd ne transmet aucune donnée.
            </p>
            {pwa.waiting ? (
              <button className="primary" onClick={() => void pwa.apply(flush)}>
                Enregistrer et mettre à jour
              </button>
            ) : (
              <button className="secondary" onClick={() => void pwa.check()}>
                Vérifier les mises à jour
              </button>
            )}
            <p role="status" className="small">
              {pwa.message}
            </p>
          </section>
          <section className="paper form-stack">
            <h2>Vos tasses et cuillères</h2>
            <p>
              La taille des tasses et des cuillères varie. Précisez les vôtres.
              Ces mesures convertissent seulement les volumes, jamais un volume
              en poids. Les quantités déjà enregistrées conservent leur
              définition; appliquez explicitement une nouvelle définition à une
              quantité pour la changer.
            </p>
            {(["cup", "tbsp", "tsp"] as const).map((key) => (
              <label key={key}>
                Volume d’une{" "}
                {key === "cup"
                  ? "tasse"
                  : key === "tbsp"
                    ? "cuillère à soupe"
                    : "cuillère à thé"}
                , en ml
                <input
                  type="text"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  placeholder="Non définie"
                  value={measures[key]}
                  onChange={(e) =>
                    setMeasures({ ...measures, [key]: e.target.value })
                  }
                />
              </label>
            ))}
            <ErrorText>{measureError}</ErrorText>
            <button className="secondary" onClick={() => void saveMeasures()}>
              Enregistrer les mesures
            </button>
          </section>
          <section className="paper">
            <h2>Un livre de recettes bien à vous</h2>
            <p className="muted">
              Cette application utilise uniquement le format actuel, version 3.
              Les fichiers d’autres versions ne sont pas importés ni modifiés.
              Conservez vos exports JSON dans un endroit de votre choix.
            </p>
          </section>
        </div>
      </div>
    </>
  );
}
