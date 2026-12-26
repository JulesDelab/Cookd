import { type Step, type TemperatureUnit } from "./model";
import { recognizeTemperatures } from "./temperatures";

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
