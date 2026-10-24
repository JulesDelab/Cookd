import {
  type Quantity,
  type ConversionSnapshot,
  type Kitchen,
  displayNumber as num,
  unitLabel,
} from "../domain/model";
import { captureConversion, convertQuantity } from "../domain/units";
import { calculationMessage } from "../messages";
export function quantityText(q: Quantity): string {
  const unit =
    q.unit === "package" && q.conversionSnapshot?.package
      ? q.conversionSnapshot.package.label
      : unitLabel(q.unit, q.amount ?? 1);
  return q.amount === null
    ? "Quantité non précisée"
    : `${num(q.amount)} ${unit}`;
}
export function definitionText(
  unit: Quantity["unit"],
  snapshot: ConversionSnapshot | null,
): string {
  if (!snapshot)
    return unit === "piece"
      ? "Unités comptées sans poids défini"
      : "Conversion non définie";
  const pack = snapshot.package;
  const basis =
    pack?.basis === "drained"
      ? " (égouttés)"
      : pack?.basis === "net"
        ? " (contenu net utilisé)"
        : pack?.basis === "unspecified"
          ? " (base non précisée)"
          : "";
  return `1 ${pack?.label || unitLabel(unit)} = ${num(snapshot.factor)} ${unitLabel(snapshot.baseUnit)}${basis}${pack?.netContent ? ` · contenu net : ${num(pack.netContent.amount)} ${unitLabel(pack.netContent.unit)}` : ""}`;
}
export function QuantityDetails({
  quantity,
  ingredientId,
  kitchen,
  onApply,
}: {
  quantity: Quantity;
  ingredientId: string | null;
  kitchen: Kitchen;
  onApply?: (snapshot: ConversionSnapshot | null) => void;
}) {
  if (["g", "kg", "ml", "l"].includes(quantity.unit)) return null;
  const current = captureConversion(
    quantity.unit,
    kitchen.ingredients.find((i) => i.id === ingredientId),
    kitchen.preferences.measures,
  );
  const changed =
    JSON.stringify(current) !== JSON.stringify(quantity.conversionSnapshot);
  const c = convertQuantity(quantity, true);
  return (
    <div className="quantity-definition small">
      <p>
        Définition conservée :{" "}
        {definitionText(quantity.unit, quantity.conversionSnapshot)}.
      </p>
      {"error" in c ? (
        quantity.amount !== null && (
          <p>{calculationMessage(c.error, quantity.unit)}</p>
        )
      ) : (
        <p>
          Équivalent : {num(c.amount)} {unitLabel(c.unit)}.
        </p>
      )}
      {onApply && changed && (
        <div className="notice">
          <p>
            Définition actuelle proposée :{" "}
            {definitionText(quantity.unit, current)}. L’appliquer changera la
            conversion de cette quantité seulement.
          </p>
          <button
            type="button"
            className="secondary"
            onClick={() => onApply(current)}
          >
            Appliquer la définition actuelle
          </button>
        </div>
      )}
    </div>
  );
}
