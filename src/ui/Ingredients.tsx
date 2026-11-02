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
import { replaceIngredient } from "../domain/ingredientUpdates";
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
          Rechercher un ingrédient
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
                Unité par défaut : {unitLabel(i.defaultUnit)}
                {i.packageAmount != null
                  ? ` · emballage habituel : ${displayNumber(i.packageAmount)} ${unitLabel(i.defaultUnit, i.packageAmount)}`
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
              Créez vos ingrédients ici ou en rédigeant une recette. Chaque
              fiche conserve son propre identifiant, même si plusieurs noms sont
              identiques.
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
            initial={editing === "new" ? undefined : editing}
            onCancel={() => setEditing(null)}
            onSave={async (i) => {
              await update((k) => {
                if (k.ingredients.some((v) => v.id === i.id))
                  replaceIngredient(k, i);
                else k.ingredients.push(i);
              });
              setEditing(null);
            }}
          />
        </Modal>
      )}
    </>
  );
}
