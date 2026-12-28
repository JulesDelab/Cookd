import type { Kitchen, Step, TemperatureUnit } from "./model";
import { temperatureText } from "./display";

export type TemperaturePreferences = Pick<
  Kitchen["preferences"],
  "temperatureDisplay" | "rounding"
>;
interface TemperatureValue {
  value: number;
  unit: TemperatureUnit;
}
interface TemperatureMention {
  start: number;
  end: number;
  values: TemperatureValue[];
  separator: string;
  sharedUnit: boolean;
}

const number = String.raw`[+\-]?\d+(?:[.,]\d+)?`;
const before = String.raw`(?<![\p{L}\p{M}\p{N}_.,+\-−])`;
const after = String.raw`(?![\p{L}\p{M}\p{N}_])`;
const rangeSeparator = String.raw`(?:\s*[-–—]\s*|\s+(?:à|et|to|and)\s+)`;
// Consume a range before looking for single values, so its endpoints stay together.
const mentions = new RegExp(
  `${before}(?:(?<first>${number})(?:\\s*(?:°\\s*)?(?<firstUnit>[CF]))?(?<separator>${rangeSeparator})(?<last>${number})\\s*(?:°\\s*)?(?<lastUnit>[CF])|(?<single>${number})\\s*(?:°\\s*)?(?<unit>[CF]))${after}`,
  "gu",
);

function followsRangeSeparator(text: string, start: number): boolean {
  let index = start - 1;
  while (index >= 0 && /\s/u.test(text[index])) index--;
  if (/[-–—]/u.test(text[index] || "")) index--;
  else {
    const end = index + 1;
    while (index >= 0 && /\p{L}/u.test(text[index])) index--;
    if (!["à", "et", "to", "and"].includes(text.slice(index + 1, end)))
      return false;
  }
  while (index >= 0 && /\s/u.test(text[index])) index--;
  return /[\d.,]/u.test(text[index] || "");
}

/** Source offsets and values only; display preferences never affect recognition. */
export function recognizeTemperatures(text: string): TemperatureMention[] {
  const result: TemperatureMention[] = [];
  for (const match of text.matchAll(mentions)) {
    const groups = match.groups!;
    // Do not recognize the tail of a malformed or chained shared-unit range.
    if (followsRangeSeparator(text, match.index)) continue;
    if (
      groups.single !== undefined &&
      /^\s*[-–—]\s*[+\-]?\d/u.test(text.slice(match.index + match[0].length))
    )
      continue;
    // A shared range needs an explicit trailing unit; do not guess an unfinished endpoint.
    const unit = groups.unit || groups.lastUnit;
    if (!unit) continue;
    const values =
      groups.single !== undefined
        ? [
            {
              value: Number(groups.single.replace(",", ".")),
              unit: unit as TemperatureUnit,
            },
          ]
        : [
            {
              value: Number(groups.first.replace(",", ".")),
              unit: (groups.firstUnit || unit) as TemperatureUnit,
            },
            {
              value: Number(groups.last.replace(",", ".")),
              unit: (groups.lastUnit || unit) as TemperatureUnit,
            },
          ];
    if (values.some((value) => !Number.isFinite(value.value))) continue;
    result.push({
      start: match.index,
      end: match.index + match[0].length,
      values,
      separator: groups.separator || "",
      sharedUnit: values.length === 2 && !(groups.firstUnit && groups.lastUnit),
    });
  }
  return result;
}

function singleTemperatureUnit(
  mentions: Iterable<TemperatureMention>,
): TemperatureUnit | null {
  let unit: TemperatureUnit | null = null;
  for (const mention of mentions)
    for (const value of mention.values) {
      if (unit && unit !== value.unit) return null;
      unit = value.unit;
    }
  return unit;
}

/** Decide once across the whole preparation, before splitting ingredient hints. */
export function canConvertPreparationTemperatures(
  steps: readonly Pick<Step, "text">[],
): boolean {
  function* mentions() {
    for (const step of steps) yield* recognizeTemperatures(step.text);
  }
  return singleTemperatureUnit(mentions()) !== null;
}

export function displayTemperatureSpans(
  text: string,
  preferences: TemperaturePreferences,
) {
  const mentions = recognizeTemperatures(text);
  if (singleTemperatureUnit(mentions) === null) return [];
  return mentions.map((mention) => {
    const values = mention.values.map((value) =>
      temperatureText(
        value.value,
        value.unit,
        preferences.temperatureDisplay,
        preferences.rounding,
      ),
    );
    const suffix = ` °${preferences.temperatureDisplay}`;
    const display = mention.sharedUnit
      ? values
          .map((value) => value.slice(0, -suffix.length))
          .join(mention.separator) + suffix
      : values.join(mention.separator);
    return { start: mention.start, end: mention.end, display };
  });
}

/** Replace only recognized spans. Never write converted text back into a recipe. */
export function displayTemperatures(
  text: string,
  preferences: TemperaturePreferences,
): string {
  let offset = 0;
  const parts: string[] = [];
  for (const span of displayTemperatureSpans(text, preferences)) {
    parts.push(text.slice(offset, span.start), span.display);
    offset = span.end;
  }
  parts.push(text.slice(offset));
  return parts.join("");
}
