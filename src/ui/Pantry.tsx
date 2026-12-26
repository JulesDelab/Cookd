import type { Update } from "../storage/changes";
import { useState } from "react";
import { errorMessage } from "../messages";
import {
  type Kitchen,
  type Unit,
  type Availability,
  type PantryItem,
  type RoundingPreferences,
  label,
  parseNumber,
  availabilityLabel,
} from "../domain/model";
import { UnitSelect, ErrorText } from "./common";
import { QuantityDetails } from "./QuantityDetails";
import { quantityText } from "../domain/display";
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
  onManage,
  onRefresh,
  refreshing,
  refreshError,
}: {
  kitchen: Kitchen;
  update: Update;
  onManage: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  refreshError: string;
}) {
  const [selected, setSelected] = useState(""),
    [amount, setAmount] = useState(""),
    [unit, setUnit] = useState<Unit>("g"),
    [mode, setMode] = useState<"measured" | "availability">("measured"),
    [availability, setAvailability] = useState<Availability>("unknown"),
    [reviewed, setReviewed] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [writing, setWriting] = useState(false);
  const busy = refreshing || writing;
  const existing = kitchen.pantry.find((p) => p.ingredientId === selected);
  const rounding = kitchen.preferences.rounding;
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
    setUnit(
      q?.unit ||
        kitchen.ingredients.find((i) => i.id === ingredientId)?.defaultUnit ||
        "g",
    );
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
    setWriting(true);
    try {
      await update(() => {
        const next: PantryItem =
          mode === "availability"
            ? { ingredientId: selected, mode, availability }
            : {
                ingredientId: selected,
                mode,
                quantities: [{ amount: n, unit }],
              };
        return { pantry: { put: [next] } };
      });
      setError("");
      setMessage("Provisions enregistrées.");
      setReviewed(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWriting(false);
    }
  }
  async function remove(ingredientId: string) {
    setWriting(true);
    setError("");
    setMessage("");
    try {
      await update(() => ({ pantry: { remove: [ingredientId] } }));
      if (selected === ingredientId) choose("");
      setMessage("Suivi retiré.");
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setWriting(false);
    }
  }
  return (
    <>
      <PantryHeading manage={onManage} refresh={onRefresh} busy={busy} />
      {refreshError && (
        <div className="notice warning" role="alert">
          {refreshError}
        </div>
      )}
      <div className="pantry-grid">
        <section className="paper form-stack">
          <h2>Suivre les provisions</h2>
          {kitchen.ingredients.length ? (
            <>
              <p>
                Une quantité vide reste inconnue. Entrez zéro si vous n’en avez
                plus.
              </p>
              <label>
                Ingrédient du garde-manger
                <select
                  value={selected}
                  disabled={busy}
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
                      onChange={setUnit}
                    />
                  </div>
                  <QuantityDetails
                    update={update}
                    kitchen={kitchen}
                    ingredientId={selected}
                    quantity={{
                      amount: parseNumber(amount),
                      unit,
                    }}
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
            <p>Ajoutez un ingrédient pour commencer le suivi.</p>
          )}
        </section>
        <section className="paper form-stack">
          <h2>Vos provisions</h2>
          {!kitchen.pantry.length && <p>Aucun ingrédient suivi.</p>}
          {kitchen.pantry.map((p) => {
            const i = kitchen.ingredients.find((i) => i.id === p.ingredientId);
            if (!i) return null;
            return (
              <div className="stock-row" key={p.ingredientId}>
                <div>
                  <h3>{label(i)}</h3>
                  <p>{stockText(p, rounding)}</p>
                  {p.mode === "measured" &&
                    p.quantities.map((q, n) => (
                      <QuantityDetails
                        update={update}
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
                    disabled={busy}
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
                    disabled={busy}
                    aria-label={`Retirer le suivi de ${label(i)}`}
                    onClick={() => void remove(i.id)}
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
    </>
  );
}

export function PantryHeading({
  manage,
  refresh,
  busy,
}: {
  manage: () => void;
  refresh: () => void;
  busy: boolean;
}) {
  return (
    <div className="page-heading">
      <h1>Garde-manger</h1>
      <div className="actions">
        <button className="secondary" onClick={manage} disabled={busy}>
          Gérer les ingrédients
        </button>
        <button className="secondary" onClick={refresh} disabled={busy}>
          Actualiser les provisions
        </button>
      </div>
    </div>
  );
}
