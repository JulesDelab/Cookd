import { type Step, type TemperatureUnit } from "./model";
import { recognizeTemperatures } from "./temperatures";

export function preparationCues(text: string): string[] {
  const durations = [
    ...text.matchAll(
      /(?<![\p{L}\p{N}.,])\d+(?:[.,]\d+)?\s*(?:min(?:ute)?s?|h(?:eures?)?|sec(?:onde)?s?|m)(?![\p{L}\p{N}])/giu,
    ),
  ].map((match) => ({ start: match.index, text: match[0] }));
  const temperatures = recognizeTemperatures(text).map((mention) => ({
    start: mention.start,
    text: text.slice(mention.start, mention.end),
  }));
  return [...durations, ...temperatures]
    .sort((a, b) => a.start - b.start)
    .map((cue) => cue.text);
}

export interface PreparationInformation {
  minutes: number | null;
  temperature: { value: number; unit: TemperatureUnit } | null;
}

/** Count occurrences before deciding visibility, including repeated equal values. */
export function preparationInformation(
  steps: readonly Pick<Step, "text">[],
): PreparationInformation {
  const durations: number[] = [];
  const temperatures: { value: number; unit: TemperatureUnit }[] = [];
  for (const step of steps) {
    // Read source units and precision, independently of display preferences.
    const text = step.text;
    for (const match of text.matchAll(
      /(?<![\p{L}\p{M}\p{N}_.,+\-])([+\-]?\d+(?:[.,]\d+)?)\s*(?:minutes|min|m)(?![\p{L}\p{M}\p{N}_])/gu,
    ))
      durations.push(Number(match[1].replace(",", ".")));
    for (const mention of recognizeTemperatures(text))
      temperatures.push(...mention.values);
  }
  const minutes = durations.length === 1 ? durations[0] : null;
  const temperature = temperatures.length === 1 ? temperatures[0] : null;
  return {
    minutes:
      minutes !== null && Number.isFinite(minutes) && minutes > 0
        ? minutes
        : null,
    temperature:
      temperature && Number.isFinite(temperature.value) ? temperature : null,
  };
}
