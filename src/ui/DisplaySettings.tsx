import { useEffect, useState } from "react";
import {
  type Kitchen,
  type RoundingPreferences,
  type TemperatureUnit,
  quantityIncrements,
  temperatureIncrements,
} from "../domain/model";
import {
  roundingFor,
  quantityNumber,
  temperatureText,
} from "../domain/display";
import { errorMessage } from "../messages";
import { ErrorText } from "./common";

export function DisplaySettings({
  kitchen,
  update,
}: {
  kitchen: Kitchen;
  update: (change: (kitchen: Kitchen) => Kitchen | void) => Promise<void>;
}) {
  const saved = roundingFor(kitchen.preferences);
  const [rounding, setRounding] = useState<RoundingPreferences>({ ...saved });
  const [unit, setUnit] = useState<TemperatureUnit>(
    kitchen.preferences.temperatureDisplay,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    setRounding({
      quantityIncrement: saved.quantityIncrement,
      temperatureIncrement: saved.temperatureIncrement,
    });
    setUnit(kitchen.preferences.temperatureDisplay);
  }, [
    saved.quantityIncrement,
    saved.temperatureIncrement,
    kitchen.preferences.temperatureDisplay,
  ]);

  async function save() {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await update((next) => {
        next.preferences.rounding = { ...rounding };
        next.preferences.temperatureDisplay = unit;
      });
      setMessage("Préférences d’affichage enregistrées.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  function edited() {
    setMessage("");
    setError("");
  }
  return (
    <section className="paper form-stack">
      <h2>Affichage</h2>
      <p>
        Choisissez comment afficher les quantités et les températures. Les
        valeurs saisies et les calculs sont conservés.
      </p>
      <label>
        Arrondi des quantités
        <select
          disabled={busy}
          value={rounding.quantityIncrement}
          onChange={(e) => {
            setRounding({
              ...rounding,
              quantityIncrement: Number(
                e.target.value,
              ) as RoundingPreferences["quantityIncrement"],
            });
            edited();
          }}
        >
          {quantityIncrements.map((value) => (
            <option key={value} value={value}>
              Au multiple de {value} g/ml le plus proche
            </option>
          ))}
        </select>
        <small className="muted">
          Exemple : 123 g → {quantityNumber(123, "g", rounding)} g
        </small>
      </label>
      <label>
        Arrondi des températures
        <select
          disabled={busy}
          value={rounding.temperatureIncrement}
          onChange={(e) => {
            setRounding({
              ...rounding,
              temperatureIncrement: Number(
                e.target.value,
              ) as RoundingPreferences["temperatureIncrement"],
            });
            edited();
          }}
        >
          {temperatureIncrements.map((value) => (
            <option key={value} value={value}>
              Au multiple de {value} {value === 1 ? "degré" : "degrés"} le plus
              proche
            </option>
          ))}
        </select>
        <small className="muted">
          Exemple : 181 °C → {temperatureText(181, "C", unit, rounding)}
        </small>
      </label>
      <label>
        Unité des températures
        <select
          disabled={busy}
          value={unit}
          onChange={(e) => {
            setUnit(e.target.value as TemperatureUnit);
            edited();
          }}
        >
          <option value="C">Celsius (°C)</option>
          <option value="F">Fahrenheit (°F)</option>
        </select>
      </label>
      <p className="small muted">
        Portions, multiplicateurs, unités comptées, tasses, cuillères et
        fractions d’emballage : une décimale au maximum. Les très petites
        valeurs positives s’affichent « &lt;0,1 ».
      </p>
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={() => void save()}
      >
        {busy ? "Enregistrement…" : "Enregistrer l’affichage"}
      </button>
      <ErrorText>{error}</ErrorText>
      <p role="status" className="success">
        {message}
      </p>
    </section>
  );
}
