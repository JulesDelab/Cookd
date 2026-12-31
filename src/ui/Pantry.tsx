import type { Update } from "../storage/changes";
import { useRef, useState } from "react";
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
import { Dropdown } from "./Dropdown";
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
  refreshing,
  refreshError,
}: {
  kitchen: Kitchen;
  update: Update;
  onManage: () => void;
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
  const ingredientSelect = useRef<HTMLDivElement>(null);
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
      <PantryHeading manage={onManage} busy={busy} />
      {refreshError && (
        <div className="notice warning" role="alert">
          {refreshError}
        </div>
      )}
      <div className="pantry-grid">
        <section className="pantry-section form-stack">
          <h2>Vos provisions</h2>
          {!kitchen.pantry.length && <p>Aucun ingrédient suivi.</p>}
          <ul className="stock-list">
            {kitchen.pantry.map((p) => {
              const ingredient = kitchen.ingredients.find(
                ({ id }) => id === p.ingredientId,
              );
              if (!ingredient) return null;
              const name = label(ingredient);
              const stock = stockText(p, rounding);
              const unavailable =
                p.mode === "availability" && p.availability === "unavailable";
              return (
                <li className="stock-row" key={p.ingredientId}>
                  <span>{name}</span>
                  <button
                    type="button"
                    className={`stock-quantity${unavailable ? " stock-unavailable" : ""}`}
                    disabled={busy}
                    aria-label={`Modifier les provisions de ${name} (${stock})`}
                    onClick={() => {
                      choose(ingredient.id);
                      ingredientSelect.current
                        ?.querySelector<HTMLElement>("[role=combobox], select")
                        ?.focus();
                    }}
                  >
                    {stock}
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    aria-label={`Retirer le suivi de ${name}`}
                    onClick={() => void remove(ingredient.id)}
                  >
                    Retirer
                  </button>
                  {p.mode === "measured" && (
                    <div className="stock-details">
                      {p.quantities.map((quantity, index) => (
                        <QuantityDetails
                          key={index}
                          update={update}
                          kitchen={kitchen}
                          ingredientId={ingredient.id}
                          quantity={quantity}
                        />
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {kitchen.pantry.length > 0 && (
            <p className="pantry-hint">
              Retirer un suivi rend le stock inconnu.
            </p>
          )}
        </section>
        <section className="pantry-section form-stack">
          <h2>Suivre un ingrédient</h2>
          {kitchen.ingredients.length ? (
            <>
              <div ref={ingredientSelect}>
                <Dropdown
                  label="Ingrédient"
                  value={selected}
                  disabled={busy}
                  onChange={choose}
                  options={[
                    { value: "", label: "Choisir un ingrédient" },
                    ...kitchen.ingredients.map((i) => ({
                      value: i.id,
                      label: label(i),
                    })),
                  ]}
                />
              </div>
              <Dropdown<typeof mode>
                label="Suivi"
                value={mode}
                disabled={busy}
                onChange={(value) => {
                  setMode(value);
                  setReviewed(false);
                }}
                options={[
                  { value: "measured", label: "Suivre une quantité" },
                  { value: "availability", label: "Suivre la disponibilité" },
                ]}
              />
              {mode === "measured" ? (
                <>
                  <div className="two-fields">
                    <label>
                      Quantité disponible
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
                    <UnitSelect value={unit} onChange={setUnit} />
                  </div>
                  <p className="pantry-hint">
                    Une quantité vide reste inconnue. Entrez 0 si vous n’en avez
                    plus.
                  </p>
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
                <div>
                  <Dropdown<Availability>
                    label="Disponibilité"
                    value={availability}
                    disabled={busy}
                    onChange={setAvailability}
                    options={(
                      Object.keys(availabilityLabel) as Availability[]
                    ).map((value) => ({
                      value,
                      label: availabilityLabel[value],
                    }))}
                  />
                  <span className="small muted">
                    La disponibilité seule ne confirme pas qu’une quantité
                    mesurée est suffisante.
                  </span>
                </div>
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
                className="filled-button"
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
      </div>
    </>
  );
}

export function PantryHeading({
  manage,
  busy,
}: {
  manage: () => void;
  busy: boolean;
}) {
  return (
    <div className="cookbook-heading cookbook-page-heading">
      <h1>Garde-manger</h1>
      <button
        type="button"
        className="ghost-button"
        onClick={manage}
        disabled={busy}
      >
        Gérer les ingrédients
      </button>
    </div>
  );
}
