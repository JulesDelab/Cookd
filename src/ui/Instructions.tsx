import { Fragment, useLayoutEffect, useRef, type ReactNode } from "react";
import { type Step, MAX_PREPARATION_TEXT_LENGTH } from "../domain/model";
import { recognizeCookingDurations } from "../domain/recipeInformation";
import {
  canConvertPreparationTemperatures,
  displayTemperatureSpans,
  type TemperaturePreferences,
} from "../domain/temperatures";
import { ErrorText } from "./common";
import {
  type IngredientReference,
  splitIngredientMentions,
} from "../domain/ingredientMentions";
import { IngredientHint } from "./IngredientHint";

function InstructionTimerButton({
  label,
  active,
  onActivate,
}: {
  label: string;
  active: boolean;
  onActivate: () => void;
}) {
  return (
    <button
      type="button"
      className="instruction-timer"
      aria-label={
        active
          ? `Voir la minuterie de ${label}`
          : `Démarrer une minuterie de ${label}`
      }
      aria-haspopup={active ? "dialog" : undefined}
      data-timer-active={active || undefined}
      onKeyDown={(event) => {
        if (event.repeat && event.key === "Enter") event.preventDefault();
      }}
      onClick={(event) => {
        onActivate();
        const button = event.currentTarget;
        requestAnimationFrame(() =>
          button.scrollIntoView({ block: "nearest" }),
        );
      }}
    >
      {label}
    </button>
  );
}

export function InstructionView({
  step,
  ingredients = [],
  preferences,
  convertTemperatures = true,
  timerControls,
}: {
  step: Step;
  ingredients?: IngredientReference[];
  preferences: TemperaturePreferences;
  convertTemperatures?: boolean;
  timerControls?: {
    recipeId: string;
    activeSources: ReadonlySet<string>;
    start: (sourceId: string, milliseconds: number) => void;
  };
}) {
  const text = step.text || "Étape à rédiger.";
  const convert =
    convertTemperatures && canConvertPreparationTemperatures([step]);
  const occurrences = new Map<number, number>();
  const durations = timerControls
    ? recognizeCookingDurations(text).map((duration) => {
        const occurrence = (occurrences.get(duration.milliseconds) ?? 0) + 1;
        occurrences.set(duration.milliseconds, occurrence);
        return {
          ...duration,
          sourceId: `${timerControls.recipeId}:${step.id}:${duration.milliseconds}:${occurrence}`,
        };
      })
    : [];
  let offset = 0;
  let durationIndex = 0;
  return (
    <div className="instruction-view">
      <p className="preserve">
        {splitIngredientMentions(text, ingredients).map((part) => {
          const start = offset;
          offset += part.text.length;
          const matches: { start: number; end: number; content: ReactNode }[] =
            [];
          while (
            durationIndex < durations.length &&
            durations[durationIndex].start < offset
          ) {
            const duration = durations[durationIndex++];
            if (duration.end > offset || part.ingredients.length) continue;
            const label = text.slice(duration.start, duration.end);
            matches.push({
              ...duration,
              content: (
                <InstructionTimerButton
                  label={label}
                  active={
                    timerControls?.activeSources.has(duration.sourceId) ?? false
                  }
                  onActivate={() =>
                    timerControls?.start(
                      duration.sourceId,
                      duration.milliseconds,
                    )
                  }
                />
              ),
            });
          }
          if (part.ingredients.length)
            return (
              <IngredientHint
                key={start}
                text={part.text}
                ingredients={part.ingredients}
              />
            );
          if (convert) {
            for (const span of displayTemperatureSpans(
              part.text,
              preferences,
            )) {
              matches.push({
                start: start + span.start,
                end: start + span.end,
                content: span.display,
              });
            }
            matches.sort((a, b) => a.start - b.start);
          }
          let cursor = start;
          const rendered = matches.map((match) => {
            const before = text.slice(cursor, match.start);
            cursor = match.end;
            return (
              <Fragment key={match.start}>
                {before}
                {match.content}
              </Fragment>
            );
          });
          return (
            <Fragment key={start}>
              {rendered}
              {text.slice(cursor, offset)}
            </Fragment>
          );
        })}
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
  entry = false,
}: {
  step: Step;
  index: number;
  onChange: (step: Step) => void;
  error?: string;
  compact?: boolean;
  entry?: boolean;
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
  return (
    <div className="instruction-composer form-stack">
      <label>
        <span className={compact ? "sr-only" : undefined}>
          {entry ? "Nouvelle étape" : `Étape ${index + 1}`}
        </span>
        <textarea
          ref={field}
          id={`step-${step.id}`}
          rows={compact ? 1 : 3}
          maxLength={MAX_PREPARATION_TEXT_LENGTH}
          value={step.text}
          aria-invalid={!!error}
          aria-describedby={`step-error-${step.id}`}
          placeholder={
            entry ? "Nouvelle étape" : "Ex. : Cuire 20 min à 180 °C."
          }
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
