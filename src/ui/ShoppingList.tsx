import {
  type Unit,
  label,
  displayNumber as num,
  unitLabel,
  availabilityLabel,
} from "../domain/model";
import {
  type shopping,
  type ShoppingKitchen,
  type ShoppingRow,
} from "../domain/shopping";
import { issueText } from "../messages";
import { download } from "./common";
import { quantityText } from "../domain/display";
import { shoppingText } from "../domain/shoppingText";
export function ShoppingList({
  kitchen,
  list,
  setSubtractPantry,
  setCheck,
  busy = false,
}: {
  kitchen: ShoppingKitchen;
  list: ReturnType<typeof shopping>;
  setSubtractPantry: (subtract: boolean) => void;
  setCheck: (row: ShoppingRow, checked: boolean) => void;
  busy?: boolean;
}) {
  const rounding = kitchen.preferences.rounding;
  const amount = (value: number, unit: Unit) =>
    quantityText({ amount: value, unit }, rounding);
  return (
    <section className="paper form-stack">
      <h2>Votre liste d’épicerie</h2>
      <label className="check-label">
        <input
          type="checkbox"
          checked={kitchen.preferences.subtractPantry}
          disabled={busy}
          onChange={(e) => setSubtractPantry(e.target.checked)}
        />
        Soustraire les provisions
      </label>
      {!kitchen.selection.some((s) => s.includedInShopping) ? (
        <div className="empty">
          <p>Ajoutez une recette pour calculer vos besoins.</p>
        </div>
      ) : (
        <>
          {list.issues.length > 0 && (
            <div className="notice warning">
              <strong>
                Liste partielle — certaines quantités sont à vérifier.
              </strong>
              <ul>
                {list.issues.map((i, n) => (
                  <li key={n}>{issueText(kitchen, i)}</li>
                ))}
              </ul>
            </div>
          )}
          {list.rows.map((r) => (
            <div
              className={`shopping-row ${kitchen.checked.includes(r.key) ? "checked" : ""}`}
              key={r.key}
            >
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={kitchen.checked.includes(r.key)}
                  aria-label={`Cocher ${label(r.ingredient)} (${unitLabel(r.unit)})`}
                  disabled={busy || !Number.isFinite(r.shortage)}
                  onChange={(e) => setCheck(r, e.target.checked)}
                />
                <span>
                  <strong>{label(r.ingredient)}</strong>
                  <small>
                    Besoin total · {amount(r.required, r.unit)}
                    {kitchen.preferences.subtractPantry && (
                      <>
                        {" "}
                        · Provisions déduites ·{" "}
                        {amount(Math.min(r.required, r.available), r.unit)}
                      </>
                    )}
                  </small>
                </span>
              </label>
              <strong className="shortage">
                {!Number.isFinite(r.shortage)
                  ? "À vérifier"
                  : r.shortage === 0
                    ? "Quantité couverte"
                    : `${amount(r.shortage, r.unit)} ${r.stockKnown ? "à prévoir" : "non couverts"}`}
              </strong>
              {(r.sources.some((q) => q.unit !== r.unit) ||
                list.issues.some(
                  (i) => i.ingredientId === r.ingredient.id,
                )) && (
                <p className="purchase-note">
                  Quantités des recettes :{" "}
                  {r.sources.map((q) => quantityText(q, rounding)).join(" + ")}.
                  {r.sources.some((q) => q.unit !== r.unit) &&
                    ` Équivalent : ${amount(r.required, r.unit)}.`}
                </p>
              )}
              {!r.stockKnown && (
                <p className="purchase-note">
                  {r.stockState === "available" || r.stockState === "low"
                    ? `${availabilityLabel[r.stockState]} · `
                    : ""}
                  Vérifiez la quantité en réserve avant d’acheter.
                </p>
              )}
              {r.purchaseCount !== undefined && r.shortage > 0 && (
                <p className="purchase-note">
                  Suggestion : {num(r.purchaseCount)} × {r.purchaseLabel} ·
                  reste prévu après les repas : {amount(r.remaining!, r.unit)}.
                  {!r.stockKnown &&
                    " Si aucun autre stock utilisable n’est disponible."}
                </p>
              )}
            </div>
          ))}
          {list.taste.length > 0 && (
            <div className="notice">
              <strong>Au goût — à vérifier séparément</strong>
              <ul>
                {list.taste.map((i) => {
                  const p = kitchen.pantry.find((p) => p.ingredientId === i.id);
                  return (
                    <li key={i.id}>
                      {label(i)} —{" "}
                      {p?.mode === "availability"
                        ? availabilityLabel[p.availability]
                        : "à vérifier"}
                      .
                    </li>
                  );
                })}
              </ul>
              <p>Ces quantités ne sont pas incluses dans les totaux mesurés.</p>
            </div>
          )}
          <button
            className="secondary"
            onClick={() =>
              download(
                "cookd-shopping-list.txt",
                shoppingText(kitchen, false),
                "text/plain",
              )
            }
          >
            {list.issues.length
              ? "Exporter la liste partielle avec les éléments à vérifier"
              : "Exporter la liste d’épicerie ↓"}
          </button>
        </>
      )}
    </section>
  );
}
