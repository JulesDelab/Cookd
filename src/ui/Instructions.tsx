import { type Step } from "../domain/model";
import { ErrorText } from "./common";
import {
  type IngredientReference,
  splitIngredientMentions,
} from "../domain/ingredientMentions";
import { IngredientHint } from "./IngredientHint";
export function InstructionView({
  step,
  ingredients = [],
}: {
  step: Step;
  ingredients?: IngredientReference[];
}) {
  const text = step.text || "Étape à rédiger.";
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
          maxLength={Math.max(20000, step.text.length)}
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
