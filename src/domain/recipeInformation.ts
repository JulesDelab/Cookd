import { type Step, type TemperatureUnit } from "./model";
import { recognizeTemperatures } from "./temperatures";

const gap = String.raw`[\p{Zs}\t]`;
const number = String.raw`\d+(?:[.,]\d+)?`;
const hours = String.raw`(?:heures?|h)`;
const minutes = String.raw`(?:minutes?|mins?)`;
const seconds = String.raw`(?:secondes?|secs?|s)`;
const hoursPart = `${number}${gap}*${hours}`;
const minutesPart = `${number}${gap}*${minutes}`;
const secondsPart = `${number}${gap}*${seconds}`;
const duration = `(?:${hoursPart}(?:${gap}*${minutesPart})?(?:${gap}*${secondsPart})?|${minutesPart}(?:${gap}*${secondsPart})?|${secondsPart})`;
const endpoint = `(?:${duration}|${number})`;
const rangeSeparator = `(?:${gap}+(?:à|a|ou)${gap}+|${gap}*[-–—−/]${gap}*)`;
const betweenPrefix = `entre${gap}+`;
const betweenSeparator = `${gap}+et${gap}+`;
const range = `(?:${betweenPrefix}${endpoint}${betweenSeparator}|(?:${endpoint}${rangeSeparator})+)${duration}`;
const durationMentions = new RegExp(
  String.raw`(?<![\p{L}\p{M}\p{N}_.,+\-−/])(?:(?<range>${range})|${duration})(?![\p{L}\p{M}\p{N}_])`,
  "giu",
);
const rangeStart = new RegExp(`^${betweenPrefix}`, "iu");
const rangeDivider = new RegExp(`${rangeSeparator}|${betweenSeparator}`, "iu");
const durationParts = new RegExp(
  `(${number})${gap}*(${hours}|${minutes}|${seconds})`,
  "giu",
);
const secondsPerUnit: Record<string, number> = { h: 3600, m: 60, s: 1 };

function durationMilliseconds(endpoints: string[]): number | undefined {
  let sharedUnit = 0;
  let minimum = Infinity;
  for (let i = endpoints.length - 1; i >= 0; i--) {
    const part = endpoints[i];
    const units = [...part.matchAll(durationParts)];
    // A bare endpoint takes the first unit of the next endpoint with a unit.
    if (units.length) sharedUnit = secondsPerUnit[units[0][2][0].toLowerCase()];
    const seconds = units.length
      ? units.reduce(
          (total, [, amount, unit]) =>
            total +
            Number(amount.replace(",", ".")) *
              secondsPerUnit[unit[0].toLowerCase()],
          0,
        )
      : Number(part.replace(",", ".")) * sharedUnit;
    const milliseconds = Math.round(seconds * 1000);
    if (!Number.isSafeInteger(milliseconds) || milliseconds <= 0) return;
    minimum = Math.min(minimum, milliseconds);
  }
  return minimum;
}

export function recognizeCookingDurations(text: string) {
  return [...text.matchAll(durationMentions)].flatMap((match) => {
    const [source] = match;
    // A slash can indicate a fraction, such as 1/2 min.
    if (source.includes("/")) return [];
    const endpoints = match.groups?.range
      ? source.replace(rangeStart, "").split(rangeDivider)
      : [source];
    const milliseconds = durationMilliseconds(endpoints);
    return milliseconds === undefined
      ? []
      : [
          {
            start: match.index,
            end: match.index + source.length,
            milliseconds,
          },
        ];
  });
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
