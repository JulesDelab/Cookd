import { type Step, MAX_PREPARATION_TEXT_LENGTH } from "../domain/model";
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
}: {
  step: Step;
  index: number;
  onChange: (step: Step) => void;
  error?: string;
}) {
  return (
    <div className="instruction-composer form-stack">
      <label>
        Étape {index + 1}
        <textarea
          id={`step-${step.id}`}
          rows={3}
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
    </div>
  );
}
