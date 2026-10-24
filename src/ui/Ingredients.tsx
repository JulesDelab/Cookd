import { useState } from "react";
import {
  type Ingredient,
  type Kitchen,
  label,
  unitLabel,
  displayNumber,
} from "../domain/model";
import { matches } from "../domain/ingredients";
import { IngredientEditor } from "./IngredientPicker";
import { Modal } from "./common";
export function Ingredients({
  kitchen,
  update,
}: {
  kitchen: Kitchen;
  update: (f: (k: Kitchen) => void) => Promise<void>;
}) {
  const [editing, setEditing] = useState<Ingredient | "new" | null>(null),
    [query, setQuery] = useState("");
  const list = query.trim()
    ? matches(query, kitchen.ingredients).map((m) => m.ingredient)
    : kitchen.ingredients;
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">UN INGRÉDIENT. UNE SEULE FICHE.</span>
          <h1>Vos ingrédients</h1>
          <p>
            Des ingrédients communs relient vos recettes à votre liste
            d’épicerie.
          </p>
        </div>
        <button className="primary" onClick={() => setEditing("new")}>
          + Ajouter un ingrédient
        </button>
      </div>
      <section className="paper form-stack">
        <label>
          Rechercher un ingrédient ou un autre nom
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Trouver un ingrédient…"
          />
        </label>
        {list.map((i) => (
          <div className="ingredient-record" key={i.id}>
            <div>
              <h3>{label(i)}</h3>
              <p className="muted">
                {i.aliases.length
                  ? `Autres noms : ${i.aliases.join(", ")}`
                  : "Aucun autre nom"}
                {i.purchasePackage
                  ? ` · ${i.purchasePackage.label} : ${i.purchasePackage.usableContent ? `${displayNumber(i.purchasePackage.usableContent.amount)} ${unitLabel(i.purchasePackage.usableContent.unit)} utilisables` : "contenu utilisable à définir"}`
                  : ""}
                {i.pieceWeightG
                  ? ` · unité : ${displayNumber(i.pieceWeightG)} g`
                  : ""}
              </p>
            </div>
            <button className="secondary" onClick={() => setEditing(i)}>
              Modifier <span className="sr-only">{label(i)}</span>
            </button>
          </div>
        ))}
        {!list.length && (
          <div className="empty">
            <h2>
              {query
                ? "Aucun ingrédient correspondant."
                : "Vos ingrédients, dans vos mots."}
            </h2>
            <p>
              Créez vos ingrédients ici ou en rédigeant une recette. Les formes
              crues, cuites et séchées restent distinctes.
            </p>
          </div>
        )}
      </section>
      {editing && (
        <Modal
          title={
            editing === "new" ? "Nouvel ingrédient" : "Modifier l’ingrédient"
          }
          onClose={() => setEditing(null)}
        >
          <IngredientEditor
            existing={kitchen.ingredients}
            initial={editing === "new" ? undefined : editing}
            onCancel={() => setEditing(null)}
            onSave={async (i) => {
              await update((k) => {
                k.ingredients = k.ingredients
                  .filter((v) => v.id !== i.id)
                  .concat(i);
                k.checked = [];
              });
              setEditing(null);
            }}
          />
        </Modal>
      )}
    </>
  );
}
