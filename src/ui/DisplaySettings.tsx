import type { Update } from "../storage/changes";
import { useEffect, useState } from "react";
import {
  type Kitchen,
  type RoundingPreferences,
  type TemperatureUnit,
  quantityIncrements,
  temperatureIncrements,
  parseAmount,
} from "../domain/model";
import { quantityNumber, temperatureText } from "../domain/display";
import { errorMessage } from "../messages";
import { ErrorText } from "./common";

export function DisplaySettings({
  kitchen,
  update,
}: {
  kitchen: Kitchen;
  update: Update;
}) {
  const saved = kitchen.preferences.rounding;
  const [rounding, setRounding] = useState<RoundingPreferences>({ ...saved });
  const [unit, setUnit] = useState<TemperatureUnit>(
    kitchen.preferences.temperatureDisplay,
  );
  const volumes = kitchen.preferences.measures;
  const [measures, setMeasures] = useState({
    cup: String(volumes.cup),
    tbsp: String(volumes.tbsp),
    tsp: String(volumes.tsp),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    setRounding({
      quantityIncrement: saved.quantityIncrement,
      temperatureIncrement: saved.temperatureIncrement,
    });
    setUnit(kitchen.preferences.temperatureDisplay);
    setMeasures({
      cup: String(volumes.cup),
      tbsp: String(volumes.tbsp),
      tsp: String(volumes.tsp),
    });
  }, [
    saved.quantityIncrement,
    saved.temperatureIncrement,
    kitchen.preferences.temperatureDisplay,
    volumes.cup,
    volumes.tbsp,
    volumes.tsp,
  ]);

  async function save() {
    setError("");
    setMessage("");
    const parsed = {
      cup: parseAmount(measures.cup),
      tbsp: parseAmount(measures.tbsp),
      tsp: parseAmount(measures.tsp),
    };
    if (
      parsed.cup === null ||
      parsed.tbsp === null ||
      parsed.tsp === null ||
      parsed.cup > 1e9 ||
      parsed.tbsp > 1e9 ||
      parsed.tsp > 1e9
    ) {
      setError(
        "Entrez un volume en millilitres supérieur à zéro et inférieur ou égal à 1 000 000 000 pour chaque mesure.",
      );
      return;
    }
    const volumes = { cup: parsed.cup, tbsp: parsed.tbsp, tsp: parsed.tsp };
    setBusy(true);
    try {
      await update((next) => ({
        preferences: {
          ...next.preferences,
          rounding: { ...rounding },
          temperatureDisplay: unit,
          measures: volumes,
        },
      }));
      setMessage("Réglages enregistrés.");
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
    <section className="paper form-stack display-measures">
      <h2>Affichage et mesures</h2>
      <p>
        Choisissez l’affichage et le volume de vos mesures. Les recettes et
        provisions gardent leurs quantités et unités saisies.
      </p>
      <div className="settings-controls">
        <div className="form-stack">
          <h3>Affichage</h3>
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
                  Au multiple de {value} {value === 1 ? "degré" : "degrés"} le
                  plus proche
                </option>
              ))}
            </select>
            <small className="muted">
              Exemple : {unit === "C" ? "181 °C" : "358 °F"} →{" "}
              {temperatureText(unit === "C" ? 181 : 358, unit, unit, rounding)}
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
        </div>
        <div className="form-stack">
          <h3>Tasses et cuillères</h3>
          <p className="small muted">
            Les mesures canadiennes sont prêtes à utiliser. Adaptez-les à vos
            ustensiles. Elles servent aux équivalents, à l’épicerie et aux
            comparaisons du garde-manger. Les quantités et unités saisies
            restent conservées. Ces mesures convertissent seulement les volumes,
            jamais les volumes en poids.
          </p>
          {(["cup", "tbsp", "tsp"] as const).map((key) => (
            <label key={key}>
              {key === "cup"
                ? "Volume d’une tasse, en ml"
                : key === "tbsp"
                  ? "Volume d’une cuillère à soupe, en ml"
                  : "Volume d’une cuillère à thé, en ml"}
              <input
                type="text"
                inputMode="decimal"
                maxLength={250}
                disabled={busy}
                value={measures[key]}
                aria-describedby="settings-feedback"
                aria-invalid={!!error && parseAmount(measures[key]) === null}
                onChange={(e) => {
                  setMeasures({ ...measures, [key]: e.target.value });
                  edited();
                }}
              />
            </label>
          ))}
        </div>
      </div>
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={() => void save()}
      >
        {busy ? "Enregistrement…" : "Enregistrer les réglages"}
      </button>
      <div id="settings-feedback">
        <ErrorText>{error}</ErrorText>
        <p role="status" className="success">
          {message}
        </p>
      </div>
    </section>
  );
}
