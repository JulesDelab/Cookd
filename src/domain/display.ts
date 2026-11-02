import {
  type Quantity,
  type RoundingPreferences,
  type TemperatureUnit,
  type Unit,
  unitLabel,
} from "./model";
import { clean } from "./units";

const normalized = (value: number) => {
  const result = clean(value);
  return result === 0 ? 0 : result;
};
const numberText = (value: number) =>
  value.toLocaleString("fr-CA", { maximumSignificantDigits: 12 });
const nearest = (value: number, increment: number) =>
  normalized(Math.round(clean(value / increment)) * increment);

/** Fixed precision for portions, factors and non-metric quantities; never changes stored values. */
export function decimalText(value: number): string {
  const exact = normalized(value);
  const rounded = nearest(exact, 0.1);
  return exact > 0 && rounded === 0 ? "<0,1" : numberText(rounded);
}

export function quantityNumber(
  value: number,
  unit: Unit,
  rounding: RoundingPreferences,
): string {
  if (!["g", "ml"].includes(unit)) return decimalText(value);
  const exact = normalized(value);
  const rounded = nearest(exact, rounding.quantityIncrement);
  return numberText(exact > 0 && rounded === 0 ? normalized(value) : rounded);
}

export function quantityText(
  quantity: Quantity,
  rounding: RoundingPreferences,
): string {
  if (quantity.amount === null) return "Quantité non précisée";
  const unit = unitLabel(quantity.unit, nearest(quantity.amount, 0.1));
  return `${quantityNumber(quantity.amount, quantity.unit, rounding)} ${unit}`;
}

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

export function temperatureText(
  value: number,
  from: TemperatureUnit,
  to: TemperatureUnit,
  rounding: RoundingPreferences,
): string {
  return `${numberText(nearest(normalized(convertTemperature(value, from, to)), rounding.temperatureIncrement))} °${to}`;
}
