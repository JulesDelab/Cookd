import type { Update } from "../storage/changes";
import {
  type Kitchen,
  type Unit,
  label,
  displayNumber as num,
  unitLabel,
  availabilityLabel,
} from "../domain/model";
import { shopping } from "../domain/shopping";
import { newSession } from "../domain/sessions";
import { issueText } from "../messages";
import { download } from "./common";
import { SessionControls } from "./SessionControls";
import { quantityText } from "../domain/display";
import { shoppingText } from "../domain/shoppingText";
export function Plan({
  kitchen,
  update,
  onRecipes,
}: {
  kitchen: Kitchen;
  update: Update;
  onRecipes: () => void;
}) {
  const ready = kitchen.recipes.filter((r) => r.status === "ready"),
    list = shopping(kitchen),
    included = kitchen.selection.filter((s) => s.includedInShopping);
  const rounding = kitchen.preferences.rounding;
  const amount = (value: number, unit: Unit) =>
    quantityText({ amount: value, unit }, rounding);
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">UN PEU D’ORGANISATION, DE BONS REPAS</span>
          <h1>Planifiez de bons repas.</h1>
          <p>
            Choisissez vos recettes. Chacune peut être adaptée par portions ou
            par ingrédient.
          </p>
        </div>
      </div>
      {!ready.length ? (
        <div className="empty paper">
          <h2>Tout commence par vos recettes.</h2>
          <p>Enregistrez une recette complète avant de planifier vos repas.</p>
          <button className="primary" onClick={onRecipes}>
            Voir mes recettes
          </button>
        </div>
      ) : (
        <div className="plan-grid">
          <section className="paper form-stack">
            <h2>Choisir les recettes</h2>
            <p>Chaque recette est comptée une seule fois.</p>
            {ready.map((r) => {
              const s = kitchen.selection.find((s) => s.recipeId === r.id);
              return (
                <div className="plan-recipe" key={r.id}>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={!!s?.includedInShopping}
                      onChange={(e) => {
                        const includedInShopping = e.target.checked;
                        void update((k) => {
                          const current =
                            k.selection.find((s) => s.recipeId === r.id) ||
                            newSession(r);
                          return {
                            selection: {
                              put: [{ ...current, includedInShopping }],
                              order: k.selection
                                .filter((s) => s.recipeId !== r.id)
                                .map((s) => s.recipeId)
                                .concat(r.id),
                            },
                            checked: [],
                          };
                        }).catch(() => {});
                      }}
                    />
                    <strong>{r.title}</strong>
                  </label>
                  {s?.includedInShopping && (
                    <SessionControls
                      recipe={r}
                      kitchen={kitchen}
                      update={update}
                    />
                  )}
                </div>
              );
            })}
          </section>
          <section className="paper form-stack">
            <div className="section-head">
              <h2>Votre liste d’épicerie</h2>
              <span className="step-badge">↗</span>
            </div>
            <p>
              Les provisions sont soustraites une fois du total. Une
              disponibilité seule ne confirme pas une quantité suffisante.
            </p>
            <label className="check-label">
              <input
                type="checkbox"
                checked={kitchen.preferences.subtractPantry}
                onChange={(e) => {
                  const subtract = e.target.checked;
                  void update((k) => {
                    return {
                      preferences: {
                        ...k.preferences,
                        subtractPantry: subtract,
                      },
                      checked: [],
                    };
                  }).catch(() => {});
                }}
              />
              Soustraire les provisions
            </label>
            {!included.length ? (
              <div className="empty">
                <h3>Une liste qui fait le compte.</h3>
                <p>Choisissez une ou plusieurs recettes pour commencer.</p>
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
                        onChange={(e) => {
                          const checked = e.target.checked;
                          void update((k) => {
                            return {
                              checked: k.checked
                                .filter((key) => key !== r.key)
                                .concat(checked ? [r.key] : []),
                            };
                          }).catch(() => {});
                        }}
                      />
                      <span>
                        <strong>{label(r.ingredient)}</strong>
                        <small>
                          Besoin : {amount(r.required, r.unit)} ·{" "}
                          {kitchen.preferences.subtractPantry
                            ? `provisions mesurées comptées : ${amount(r.available, r.unit)}`
                            : "provisions non soustraites"}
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
                        {r.sources
                          .map((q) => quantityText(q, rounding))
                          .join(" + ")}
                        .
                        {r.sources.some((q) => q.unit !== r.unit) &&
                          ` Équivalent : ${amount(r.required, r.unit)}.`}
                      </p>
                    )}
                    {!r.stockKnown && (
                      <p className="purchase-note">
                        {r.stockState === "available" || r.stockState === "low"
                          ? `${availabilityLabel[r.stockState]} · `
                          : ""}
                        Quantité disponible à vérifier. Ce montant n’est pas une
                        pénurie confirmée.
                      </p>
                    )}
                    {r.purchaseCount !== undefined && r.shortage > 0 && (
                      <p className="purchase-note">
                        Suggestion : {num(r.purchaseCount)} × {r.purchaseLabel}{" "}
                        · reste prévu après les repas :{" "}
                        {amount(r.remaining!, r.unit)}.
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
                        const p = kitchen.pantry.find(
                          (p) => p.ingredientId === i.id,
                        );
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
                    <p>
                      Ces quantités ne sont pas incluses dans les totaux
                      mesurés.
                    </p>
                  </div>
                )}
                <button
                  className="secondary"
                  onClick={() =>
                    download(
                      "cookd-shopping-list.txt",
                      shoppingText(kitchen),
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
        </div>
      )}
    </>
  );
}
