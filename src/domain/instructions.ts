import {
  type Step,
  type InstructionPart,
  type TemperatureUnit,
  type TemperatureDisplay,
  id,
  displayNumber,
  parseTemperature,
  parseAmount,
} from "./model";
export function convertTemperature(
  value: number,
  from: TemperatureUnit,
  to: TemperatureUnit,
) {
  return from === to
    ? value
    : to === "C"
      ? ((value - 32) * 5) / 9
      : (value * 9) / 5 + 32;
}
export function ovenSetting(value: number, unit: TemperatureUnit) {
  const increment = unit === "C" ? 10 : 25;
  return Math.round(value / increment) * increment;
}
export function partText(
  p: InstructionPart,
  display: TemperatureDisplay = "entered",
): string {
  if (p.type === "text") return p.text;
  if (p.value === null)
    return p.type === "duration"
      ? "[durée à préciser]"
      : "[température à préciser]";
  if (p.type === "duration") return `${displayNumber(p.value)} ${p.unit}`;
  const unit = display === "entered" ? p.unit : display;
  const converted = convertTemperature(p.value, p.unit, unit);
  return unit === p.unit
    ? `${displayNumber(p.value)} °${unit}`
    : `${converted.toLocaleString("fr-CA", { maximumFractionDigits: 1 })} °${unit} (conversion)`;
}
export function stepText(
  s: Step,
  display: TemperatureDisplay = "entered",
): string {
  return s.kind === "text"
    ? s.text
    : s.parts.map((p) => partText(p, display)).join("");
}
export function numericStep(s: Step<string>): Step {
  return s.kind === "text"
    ? s
    : {
        ...s,
        parts: s.parts.map((p) =>
          p.type === "text"
            ? p
            : {
                ...p,
                value:
                  p.type === "duration"
                    ? parseAmount(p.value)
                    : parseTemperature(p.value),
              },
        ),
      };
}
export function cookingStep(): Step<string> {
  return {
    id: id(),
    kind: "structured",
    parts: [
      { id: id(), type: "text", text: "Cuire pendant " },
      { id: id(), type: "duration", value: "", unit: "min" },
      { id: id(), type: "text", text: " à " },
      { id: id(), type: "temperature", value: "", unit: "C" },
      { id: id(), type: "text", text: "." },
    ],
  };
}
export function insertField(
  s: Step<string>,
  type: "duration" | "temperature",
  at?: { partId: string; offset: number },
): Step<string> {
  const parts: InstructionPart<string>[] =
    s.kind === "text"
      ? [{ id: s.id, type: "text", text: s.text }]
      : structuredClone(s.parts);
  const field: InstructionPart<string> =
    type === "duration"
      ? { id: id(), type, value: "", unit: "min" }
      : { id: id(), type, value: "", unit: "C" };
  const n = at
    ? parts.findIndex((p) => p.id === at.partId && p.type === "text")
    : -1;
  const p = parts[n];
  if (p?.type === "text" && at) {
    const offset = Math.max(0, Math.min(p.text.length, at.offset));
    parts.splice(n, 1, { ...p, text: p.text.slice(0, offset) }, field, {
      id: id(),
      type: "text",
      text: p.text.slice(offset),
    });
  } else parts.push(field, { id: id(), type: "text", text: "" });
  return { id: s.id, kind: "structured", parts };
}
export function removePart(
  s: Step<string>,
  partId: string,
  replaceWithText = false,
): Step<string> {
  if (s.kind === "text") return s;
  const parts: InstructionPart<string>[] = [];
  for (const p of s.parts) {
    let next = p;
    if (p.id === partId) {
      if (!replaceWithText) continue;
      const numeric = numericStep({ id: s.id, kind: "structured", parts: [p] });
      next = { id: p.id, type: "text", text: stepText(numeric) };
    }
    const previous = parts.at(-1);
    if (previous?.type === "text" && next.type === "text")
      previous.text += next.text;
    else parts.push({ ...next });
  }
  if (!parts.length) return { id: s.id, kind: "text", text: "" };
  if (parts.every((p) => p.type === "text"))
    return {
      id: s.id,
      kind: "text",
      text: parts.map((p) => (p.type === "text" ? p.text : "")).join(""),
    };
  return { ...s, parts };
}
