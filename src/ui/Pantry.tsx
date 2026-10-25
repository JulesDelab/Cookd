import { useState } from "react";
import { errorMessage, issueText } from "../messages";
import {
  type Kitchen,
  type Unit,
  type Availability,
  type ConversionSnapshot,
  type PantryItem,
  type RoundingPreferences,
  label,
  parseNumber,
  unitLabel,
  availabilityLabel,
} from "../domain/model";
import { captureConversion } from "../domain/units";
import { leftovers } from "../domain/shopping";
import { Ingredients } from "./Ingredients";
import { UnitSelect, ErrorText } from "./common";
import { QuantityDetails } from "./QuantityDetails";
import { decimalText, quantityText, roundingFor } from "../domain/display";
function stockText(p: PantryItem, rounding: RoundingPreferences): string {
  return p.mode === "availability"
    ? availabilityLabel[p.availability]
    : p.quantities
        .map((quantity) => quantityText(quantity, rounding))
        .join(" + ");
}
export function Pantry({
  kitchen,
  update,
  onRecipe,
}: {
  kitchen: Kitchen;
  update: (fn: (k: Kitchen) => void) => Promise<void>;
  onRecipe: (id: string) => void;
}) {
  const [manage, setManage] = useState(false),
    [selected, setSelected] = useState(""),
    [amount, setAmount] = useState(""),
    [unit, setUnit] = useState<Unit>("g"),
    [snapshot, setSnapshot] = useState<ConversionSnapshot | null>(null),
    [mode, setMode] = useState<"measured" | "availability">("measured"),
    [availability, setAvailability] = useState<Availability>("unknown"),
    [reviewed, setReviewed] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [focus, setFocus] = useState("");
  const existing = kitchen.pantry.find((p) => p.ingredientId === selected);
  const rounding = roundingFor(kitchen.preferences);
  const replacing =
    !!existing &&
    (existing.mode !== mode ||
      (existing.mode === "measured" && existing.quantities.length > 1));
  function choose(ingredientId: string) {
    const p = kitchen.pantry.find((p) => p.ingredientId === ingredientId);
    const q = p?.mode === "measured" ? p.quantities[0] : undefined;
    setSelected(ingredientId);
    setMode(p?.mode || "measured");
    setAvailability(p?.mode === "availability" ? p.availability : "unknown");
    setAmount(q?.amount == null ? "" : String(q.amount));
    setUnit(q?.unit || "g");
    setSnapshot(q?.conversionSnapshot || null);
    setReviewed(false);
    setError("");
    setMessage("");
  }
  async function save() {
    if (!kitchen.ingredients.some((i) => i.id === selected)) {
      setError("Choisissez d’abord un ingrédient.");
      return;
    }
    const n = parseNumber(amount);
    if (
      mode === "measured" &&
      amount.trim() &&
      (n === null || n < 0 || n > 1e9)
    ) {
      setError(
        "Entrez une quantité positive ou zéro, ou laissez le champ vide si elle est inconnue.",
      );
      return;
    }
    if (replacing && !reviewed) {
      setError("Vérifiez les renseignements remplacés avant d’enregistrer.");
      return;
    }
    setBusy(true);
    try {
      await update((k) => {
        const next: PantryItem =
          mode === "availability"
            ? { ingredientId: selected, mode, availability }
            : {
                ingredientId: selected,
                mode,
                quantities: [{ amount: n, unit, conversionSnapshot: snapshot }],
              };
        k.pantry = k.pantry
          .filter((p) => p.ingredientId !== selected)
          .concat(next);
        k.checked = [];
      });
      setError("");
      setMessage("Provisions enregistrées sur cet appareil.");
      setFocus(selected);
      setReviewed(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  if (manage)
    return (
      <>
        <button className="text-button back" onClick={() => setManage(false)}>
          ← Retour au garde-manger
        </button>
        <Ingredients kitchen={kitchen} update={update} />
      </>
    );
  const suggestions = focus ? leftovers(kitchen, focus) : [];
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">PROFITEZ DE CE QUE VOUS AVEZ</span>
          <h1>Un peu moins de gaspillage.</h1>
          <p>Gardez vos provisions à jour, un ingrédient à la fois.</p>
        </div>
        <button className="secondary" onClick={() => setManage(true)}>
          Gérer les ingrédients
        </button>
      </div>
      <div className="pantry-grid">
        <section className="paper form-stack">
          <h2>Qu’avez-vous sous la main?</h2>
          <p>
            Planifier, adapter une recette ou cocher l’épicerie ne modifie
            jamais vos provisions. Une quantité vide reste inconnue; zéro
            signifie que vous n’en avez plus.
          </p>
          {kitchen.ingredients.length ? (
            <>
              <label>
                Ingrédient du garde-manger
                <select
                  value={selected}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">Choisir un ingrédient</option>
                  {kitchen.ingredients.map((i) => (
                    <option key={i.id} value={i.id}>
                      {label(i)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Suivi des provisions
                <select
                  value={mode}
                  onChange={(e) => {
                    setMode(e.target.value as typeof mode);
                    setReviewed(false);
                  }}
                >
                  <option value="measured">Suivre une quantité</option>
                  <option value="availability">Suivre la disponibilité</option>
                </select>
              </label>
              {mode === "measured" ? (
                <>
                  <div className="two-fields">
                    <label>
                      Quantité totale disponible
                      <input
                        type="text"
                        inputMode="decimal"
                        value={amount}
                        maxLength={250}
                        placeholder="Inconnue"
                        aria-describedby="pantry-error"
                        aria-invalid={!!error}
                        onChange={(e) => setAmount(e.target.value)}
                      />
                    </label>
                    <UnitSelect
                      label="Unité des provisions"
                      value={unit}
                      onChange={(next) => {
                        setUnit(next);
                        setSnapshot(
                          captureConversion(
                            next,
                            kitchen.ingredients.find((i) => i.id === selected),
                            kitchen.preferences.measures,
                          ),
                        );
                      }}
                    />
                  </div>
                  <QuantityDetails
                    kitchen={kitchen}
                    ingredientId={selected}
                    quantity={{
                      amount: parseNumber(amount),
                      unit,
                      conversionSnapshot: snapshot,
                    }}
                    onApply={setSnapshot}
                  />
                </>
              ) : (
                <label>
                  Disponibilité
                  <select
                    value={availability}
                    onChange={(e) =>
                      setAvailability(e.target.value as Availability)
                    }
                  >
                    {Object.entries(availabilityLabel).map(([key, value]) => (
                      <option key={key} value={key}>
                        {value}
                      </option>
                    ))}
                  </select>
                  <span className="small muted">
                    La disponibilité seule ne confirme pas qu’une quantité
                    mesurée est suffisante.
                  </span>
                </label>
              )}
              {existing && (
                <p className="small">
                  Actuellement enregistré : {stockText(existing, rounding)}.
                </p>
              )}
              {replacing && (
                <label className="check-label notice">
                  <input
                    type="checkbox"
                    checked={reviewed}
                    onChange={(e) => setReviewed(e.target.checked)}
                  />
                  Remplacer ces renseignements par le nouveau suivi indiqué
                  ci-dessus.
                </label>
              )}
              <div id="pantry-error">
                <ErrorText>{error}</ErrorText>
              </div>
              <button
                className="primary"
                disabled={busy}
                onClick={() => void save()}
              >
                {busy ? "Enregistrement…" : "Enregistrer les provisions"}
              </button>
              <p role="status" className="success">
                {message}
              </p>
            </>
          ) : (
            <button className="secondary" onClick={() => setManage(true)}>
              + Ajouter un ingrédient
            </button>
          )}
        </section>
        <section className="paper form-stack">
          <h2>Vos provisions</h2>
          {!kitchen.pantry.length && (
            <p className="muted">
              Aucun suivi enregistré. Les quantités disponibles restent
              inconnues.
            </p>
          )}
          {kitchen.pantry.map((p) => {
            const i = kitchen.ingredients.find((i) => i.id === p.ingredientId)!;
            return (
              <div className="stock-row" key={p.ingredientId}>
                <div>
                  <h3>{label(i)}</h3>
                  <p>{stockText(p, rounding)}</p>
                  {p.mode === "measured" &&
                    p.quantities.map((q, n) => (
                      <QuantityDetails
                        key={n}
                        kitchen={kitchen}
                        ingredientId={i.id}
                        quantity={q}
                      />
                    ))}
                </div>
                <div className="actions">
                  <button
                    className="secondary"
                    onClick={() => {
                      choose(i.id);
                      document.getElementById("main")?.scrollIntoView();
                    }}
                  >
                    Modifier{" "}
                    <span className="sr-only">
                      les provisions de {label(i)}
                    </span>
                  </button>
                  <button
                    className="text-button"
                    aria-label={`Retirer le suivi de ${label(i)}`}
                    onClick={() =>
                      void update((k) => {
                        k.pantry = k.pantry.filter(
                          (v) => v.ingredientId !== i.id,
                        );
                        k.checked = [];
                      })
                        .then(() => {
                          if (selected === i.id) choose("");
                        })
                        .catch(() => {})
                    }
                  >
                    Retirer le suivi
                  </button>
                </div>
              </div>
            );
          })}
          <p className="small muted">
            Retirer un suivi rend le stock inconnu. Choisissez « Non disponible
            » pour signaler une absence connue.
          </p>
        </section>
      </div>
      <section className="leftovers">
        <div className="page-heading">
          <div>
            <span className="eyebrow">PARTEZ DE CE QUE VOUS AVEZ</span>
            <h2>Quoi cuisiner?</h2>
            <p>
              Vos recettes, avec les ingrédients exacts. Aucun remplacement
              n’est présumé.
            </p>
          </div>
        </div>
        <label className="focus-select">
          Ingrédient à utiliser
          <select value={focus} onChange={(e) => setFocus(e.target.value)}>
            <option value="">Choisir un ingrédient du garde-manger</option>
            {kitchen.ingredients
              .filter((i) =>
                kitchen.pantry.some((p) => p.ingredientId === i.id),
              )
              .map((i) => (
                <option key={i.id} value={i.id}>
                  {label(i)}
                </option>
              ))}
          </select>
        </label>
        {!focus ? (
          <div className="empty">
            <p>Choisissez un ingrédient pour voir vos recettes.</p>
          </div>
        ) : !suggestions.length ? (
          <div className="empty paper">
            <h2>
              Aucune recette complète n’utilise cet ingrédient pour le moment.
            </h2>
          </div>
        ) : (
          <div className="suggestion-grid">
            {suggestions.map((s) => (
              <article className="paper form-stack" key={s.recipe.id}>
                <span className="eyebrow">MÊME INGRÉDIENT</span>
                <h2>{s.recipe.title}</h2>
                <p>
                  Pour {decimalText(s.recipe.portions!)} portions.{" "}
                  {s.usable
                    ? "Utilise une quantité connue de cet ingrédient."
                    : "La quantité disponible est à vérifier."}
                </p>
                <div>
                  <h3>Déjà disponible</h3>
                  {s.available.length ? (
                    <ul>
                      {s.available.map((r) => (
                        <li key={r.key}>
                          {label(r.ingredient)} :{" "}
                          {quantityText(
                            {
                              amount: Math.min(r.required, r.available),
                              unit: r.unit,
                              conversionSnapshot: null,
                            },
                            rounding,
                          )}{" "}
                          sur{" "}
                          {quantityText(
                            {
                              amount: r.required,
                              unit: r.unit,
                              conversionSnapshot: null,
                            },
                            rounding,
                          )}
                          .
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>Aucune quantité compatible connue.</p>
                  )}
                </div>
                <div>
                  <h3>À prévoir</h3>
                  {s.additional.length ? (
                    <ul>
                      {s.additional.map((r) => (
                        <li key={r.key}>
                          {label(r.ingredient)} :{" "}
                          {quantityText(
                            {
                              amount: r.shortage,
                              unit: r.unit,
                              conversionSnapshot: null,
                            },
                            rounding,
                          )}{" "}
                          {r.stockKnown
                            ? "manquants"
                            : "non couverts par un stock connu — à vérifier"}
                          .
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>
                      {s.complete
                        ? "Les quantités mesurées sont couvertes."
                        : "Vérifiez aussi les éléments ci-dessous."}
                    </p>
                  )}
                </div>
                {s.taste.length > 0 && (
                  <p>Au goût — à vérifier : {s.taste.map(label).join(", ")}.</p>
                )}
                {s.issues.length > 0 && (
                  <div className="notice warning">
                    {s.issues.map((issue, n) => (
                      <p key={n}>{issueText(kitchen, issue)}</p>
                    ))}
                  </div>
                )}
                <p className="small muted">
                  Les recettes utilisant un stock mesuré passent en premier,
                  puis celles demandant moins d’ingrédients à prévoir.
                </p>
                <button
                  className="secondary"
                  onClick={() => onRecipe(s.recipe.id)}
                >
                  Voir la recette →
                </button>
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
