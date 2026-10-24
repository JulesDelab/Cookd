import { useRef } from "react";
import {
  type Step,
  type InstructionPart,
  type TemperatureDisplay,
  displayNumber,
  stepComplete,
  parseAmount,
  parseTemperature,
} from "../domain/model";
import {
  insertField,
  removePart,
  numericStep,
  stepText,
  convertTemperature,
  ovenSetting,
} from "../domain/instructions";
import { ErrorText, move } from "./common";
export function InstructionView({
  step,
  display = "entered",
}: {
  step: Step;
  display?: TemperatureDisplay;
}) {
  return (
    <div className="instruction-view">
      <p className="preserve">
        {stepText(step, display) || "Étape à rédiger."}
      </p>
      {step.kind === "structured" &&
        display !== "entered" &&
        step.parts.map((p) =>
          p.type === "temperature" && p.value !== null && p.unit !== display ? (
            <small className="conversion-hint" key={p.id}>
              Température saisie : {displayNumber(p.value)} °{p.unit} · ≈{" "}
              {displayNumber(
                ovenSetting(
                  convertTemperature(p.value, p.unit, display),
                  display,
                ),
              )}{" "}
              °{display} — réglage arrondi.
            </small>
          ) : null,
        )}
    </div>
  );
}
export function CardInstruction({
  steps,
  selected,
  display,
}: {
  steps: Step[];
  selected: string | null;
  display: TemperatureDisplay;
}) {
  const index = steps.findIndex((s) => s.id === selected);
  if (index < 0) return null;
  return (
    <span className="card-instruction">
      <small>Repère de cuisson · Étape {index + 1}</small>
      <span className="card-instruction-text">
        {stepComplete(steps[index])
          ? stepText(steps[index], display)
          : "Instruction à compléter"}
      </span>
    </span>
  );
}
export function InstructionEditor({
  step,
  index,
  onChange,
  error,
}: {
  step: Step<string>;
  index: number;
  onChange: (s: Step<string>) => void;
  error?: string;
}) {
  const caret = useRef<{ partId: string; offset: number } | undefined>(
    undefined,
  );
  const prefix = `Étape ${index + 1}`;
  function insert(type: "duration" | "temperature") {
    const next = insertField(step, type, caret.current);
    onChange(next);
    const previous = new Set(
      step.kind === "structured" ? step.parts.map((p) => p.id) : [],
    );
    const added =
      next.kind === "structured"
        ? next.parts.find((p) => p.type !== "text" && !previous.has(p.id))
        : undefined;
    caret.current = undefined;
    requestAnimationFrame(() => {
      if (added) document.getElementById(`part-${added.id}`)?.focus();
    });
  }
  function patchPart(part: InstructionPart<string>) {
    if (step.kind === "structured")
      onChange({
        ...step,
        parts: step.parts.map((p) => (p.id === part.id ? part : p)),
      });
  }
  function remember(partId: string, element: HTMLTextAreaElement) {
    caret.current = { partId, offset: element.selectionStart };
  }
  return (
    <div className="instruction-composer form-stack">
      {step.kind === "text" ? (
        <label>
          {prefix}
          <textarea
            id={`step-${step.id}`}
            rows={3}
            maxLength={20000}
            value={step.text}
            aria-invalid={!!error}
            aria-describedby={`step-error-${step.id}`}
            placeholder="Quelle est la prochaine étape?"
            onChange={(e) => onChange({ ...step, text: e.target.value })}
            onSelect={(e) => remember(step.id, e.currentTarget)}
            onFocus={(e) => remember(step.id, e.currentTarget)}
          />
        </label>
      ) : (
        <>
          <h3 id={`step-${step.id}`} tabIndex={-1}>
            {prefix}
          </h3>
          {step.parts.map((p, n) => (
            <div className="instruction-part" key={p.id}>
              {p.type === "text" ? (
                <label>
                  Texte {n + 1}
                  <textarea
                    id={`part-${p.id}`}
                    rows={2}
                    maxLength={20000}
                    aria-label={`${prefix}, texte ${n + 1}`}
                    value={p.text}
                    onChange={(e) => patchPart({ ...p, text: e.target.value })}
                    onSelect={(e) => remember(p.id, e.currentTarget)}
                    onFocus={(e) => remember(p.id, e.currentTarget)}
                  />
                </label>
              ) : (
                <div className="two-fields">
                  <label>
                    {p.type === "duration"
                      ? "Durée de cette étape"
                      : "Température saisie"}
                    <input
                      id={`part-${p.id}`}
                      type="text"
                      inputMode="decimal"
                      maxLength={250}
                      value={p.value}
                      placeholder="À préciser"
                      aria-label={`${prefix}, ${p.type === "duration" ? "durée" : "température"} ${n + 1}`}
                      aria-invalid={
                        !!error &&
                        (p.type === "duration"
                          ? parseAmount(p.value)
                          : parseTemperature(p.value)) === null
                      }
                      aria-describedby={`step-error-${step.id}`}
                      onChange={(e) =>
                        patchPart({ ...p, value: e.target.value })
                      }
                    />
                  </label>
                  {p.type === "duration" ? (
                    <label>
                      Unité de durée
                      <select
                        aria-label={`${prefix}, unité de durée ${n + 1}`}
                        value={p.unit}
                        onChange={(e) =>
                          patchPart({
                            ...p,
                            unit: e.target.value as "s" | "min" | "h",
                          })
                        }
                      >
                        <option value="s">secondes</option>
                        <option value="min">minutes</option>
                        <option value="h">heures</option>
                      </select>
                    </label>
                  ) : (
                    <label>
                      Unité saisie
                      <select
                        aria-label={`${prefix}, unité de température ${n + 1}`}
                        value={p.unit}
                        onChange={(e) =>
                          patchPart({ ...p, unit: e.target.value as "C" | "F" })
                        }
                      >
                        <option value="C">°C</option>
                        <option value="F">°F</option>
                      </select>
                    </label>
                  )}
                </div>
              )}
              <div className="row-actions">
                <button
                  type="button"
                  className="icon"
                  aria-label={`${prefix}, monter le champ ${n + 1}`}
                  disabled={n === 0}
                  onClick={() =>
                    onChange({ ...step, parts: move(step.parts, n, n - 1) })
                  }
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="icon"
                  aria-label={`${prefix}, descendre le champ ${n + 1}`}
                  disabled={n === step.parts.length - 1}
                  onClick={() =>
                    onChange({ ...step, parts: move(step.parts, n, n + 1) })
                  }
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="text-button"
                  aria-label={`${prefix}, retirer le champ ${n + 1}`}
                  onClick={() => {
                    onChange(removePart(step, p.id));
                    caret.current = undefined;
                    requestAnimationFrame(() =>
                      document.getElementById(`step-${step.id}`)?.focus(),
                    );
                  }}
                >
                  Retirer ce champ
                </button>
                {p.type !== "text" && (
                  <button
                    type="button"
                    className="text-button"
                    aria-label={`${prefix}, remplacer le champ ${n + 1} par du texte`}
                    disabled={
                      (p.type === "duration"
                        ? parseAmount(p.value)
                        : parseTemperature(p.value)) === null
                    }
                    onClick={() => {
                      onChange(removePart(step, p.id, true));
                      caret.current = undefined;
                    }}
                  >
                    Remplacer par du texte
                  </button>
                )}
              </div>
            </div>
          ))}
        </>
      )}
      <p className="small muted">
        Placez le curseur dans le texte pour choisir l’endroit de l’insertion.
        Sans position choisie, le champ est ajouté à la fin.
      </p>
      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={step.kind === "structured" && step.parts.length > 497}
          onClick={() => insert("duration")}
        >
          Insérer une durée
        </button>
        <button
          type="button"
          className="secondary"
          disabled={step.kind === "structured" && step.parts.length > 497}
          onClick={() => insert("temperature")}
        >
          Insérer une température
        </button>
      </div>
      {step.kind === "structured" && (
        <div className="instruction-preview">
          <strong>Aperçu</strong>
          <InstructionView step={numericStep(step)} />
        </div>
      )}
      <div id={`step-error-${step.id}`}>
        <ErrorText>{error}</ErrorText>
      </div>
    </div>
  );
}
