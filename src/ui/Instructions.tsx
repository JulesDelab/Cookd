import { useLayoutEffect, useRef } from "react";
import { type Step, MAX_PREPARATION_TEXT_LENGTH } from "../domain/model";
import { preparationCues } from "../domain/recipeInformation";
import {
  canConvertPreparationTemperatures,
  displayTemperatures,
  type TemperaturePreferences,
} from "../domain/temperatures";
import { ErrorText } from "./common";
import {
  type IngredientReference,
  splitIngredientMentions,
} from "../domain/ingredientMentions";
import { IngredientHint } from "./IngredientHint";
export function InstructionView({
  step,
  ingredients = [],
  preferences,
  convertTemperatures = true,
}: {
  step: Step;
  ingredients?: IngredientReference[];
  preferences: TemperaturePreferences;
  convertTemperatures?: boolean;
}) {
  const text = step.text || "Étape à rédiger.";
  const convert =
    convertTemperatures && canConvertPreparationTemperatures([step]);
  return (
    <div className="instruction-view">
      <p className="preserve">
        {splitIngredientMentions(text, ingredients).map((part, index) =>
          part.ingredients.length ? (
            <IngredientHint
              key={index}
              text={part.text}
              ingredients={part.ingredients}
            />
          ) : convert ? (
            displayTemperatures(part.text, preferences)
          ) : (
            part.text
          ),
        )}
      </p>
    </div>
  );
}
export function InstructionEditor({
  step,
  index,
  onChange,
  error,
  compact = false,
}: {
  step: Step;
  index: number;
  onChange: (step: Step) => void;
  error?: string;
  compact?: boolean;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (!compact || CSS.supports("field-sizing", "content")) return;
    const textarea = field.current!;
    const grow = () => {
      textarea.style.height = "auto";
      textarea.style.height = textarea.scrollHeight + 2 + "px";
    };
    grow();
    let width = textarea.offsetWidth;
    const observer = new ResizeObserver(() => {
      if (width === textarea.offsetWidth) return;
      width = textarea.offsetWidth;
      grow();
    });
    observer.observe(textarea);
    return () => observer.disconnect();
  }, [step.text, compact]);
  const cues = compact ? preparationCues(step.text) : [];
  return (
    <div className="instruction-composer form-stack">
      <label>
        <span className={compact ? "sr-only" : undefined}>
          Étape {index + 1}
        </span>
        <textarea
          ref={field}
          id={`step-${step.id}`}
          rows={compact ? 1 : 3}
          maxLength={MAX_PREPARATION_TEXT_LENGTH}
          value={step.text}
          aria-invalid={!!error}
          aria-describedby={`step-error-${step.id}`}
          placeholder="Ex. : Cuire 20 min à 180 °C."
          onChange={(event) =>
            onChange({ id: step.id, text: event.target.value })
          }
        />
      </label>
      <div id={`step-error-${step.id}`}>
        <ErrorText>{error}</ErrorText>
      </div>
      {!!cues.length && (
        <div
          className="cookbook-cues"
          aria-label="Durées et températures reconnues"
        >
          {cues.map((cue, index) => (
            <span key={index}>{cue}</span>
          ))}
        </div>
      )}
    </div>
  );
}
