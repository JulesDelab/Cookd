import {
  type Kitchen,
  type BaseUnit,
  label,
  availabilityLabel,
  displayNumber,
} from "./model";
import { shopping } from "./shopping";
import { resolveSession } from "./sessions";
import { decimalText, quantityText, roundingFor } from "./display";
import { issueText } from "../messages";

export function shoppingText(kitchen: Kitchen): string {
  const list = shopping(kitchen);
  const rounding = roundingFor(kitchen.preferences);
  const amount = (value: number, unit: BaseUnit) =>
    Number.isFinite(value)
      ? quantityText(
          { amount: value, unit, conversionSnapshot: null },
          rounding,
        )
      : "quantité inconnue";
  return [
    "COOKD — LISTE D’ÉPICERIE",
    list.issues.length
      ? "LISTE PARTIELLE — consultez les éléments à vérifier."
      : "Besoins pour les recettes choisies.",
    "Cocher un article ne modifie pas le garde-manger.",
    kitchen.preferences.subtractPantry
      ? "Les provisions mesurées ont été soustraites une seule fois."
      : "Les provisions ne sont pas soustraites.",
    "",
    ...kitchen.selection
      .filter((session) => session.includedInShopping)
      .map((session) => {
        const recipe = kitchen.recipes.find((r) => r.id === session.recipeId);
        const result = resolveSession(recipe, session);
        return `${recipe?.title} — ${(session.inputDraft?.method || session.scaling.method) === "ingredient" ? "par ingrédient" : "par portions"} — ${"error" in result ? "session à compléter" : `${decimalText(result.portions)} portions`}`;
      }),
    "",
    ...list.rows.map(
      (row) =>
        `${kitchen.checked.includes(row.key) ? "[x]" : "[ ]"} ${label(row.ingredient)} : ${amount(row.shortage, row.unit)} ${row.stockKnown ? "à prévoir" : "non couverts par un stock connu — stock à vérifier"} (besoin : ${amount(row.required, row.unit)}, provisions comptées : ${amount(row.available, row.unit)})${row.purchaseCount !== undefined ? ` · ${displayNumber(row.purchaseCount)} × ${row.purchaseLabel}; reste prévu : ${amount(row.remaining!, row.unit)}${row.stockKnown ? "" : "; suggestion si aucun autre stock utilisable"}` : ""}`,
    ),
    ...list.taste.map((ingredient) => {
      const pantry = kitchen.pantry.find(
        (p) => p.ingredientId === ingredient.id,
      );
      return `Au goût : ${label(ingredient)} — ${pantry?.mode === "availability" ? availabilityLabel[pantry.availability] : "à vérifier"}`;
    }),
    ...list.issues.map((issue) => `À vérifier : ${issueText(kitchen, issue)}`),
  ].join("\n");
}
