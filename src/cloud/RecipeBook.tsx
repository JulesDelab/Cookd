import { useState } from "react";
import type { Kitchen } from "../domain/model";
import { recipeIngredientReferences } from "../domain/ingredientMentions";
import { normalizeName } from "../domain/ingredients";
import { quantityText } from "../domain/display";
import { canConvertPreparationTemperatures } from "../domain/temperatures";
import { ErrorText, Modal } from "../ui/common";
import { InstructionView } from "../ui/Instructions";
import { editorRecipe, type RecipeSummary, type StoredRecipe } from "./schema";

export type RecipePage = { items: RecipeSummary[]; nextCursor: string | null };

export function RecipeBook({
  page,
  hasDraft,
  busy,
  newRecipe,
  resume,
  open,
  more,
}: {
  page: RecipePage;
  hasDraft: boolean;
  busy: boolean;
  newRecipe: () => void;
  resume: () => void;
  open: (id: string) => void;
  more: () => void;
}) {
  const [query, setQuery] = useState("");
  const [favourites, setFavourites] = useState(false);
  const search = normalizeName(query);
  const recipes = page.items.filter(
    (recipe) =>
      (!favourites || recipe.favourite) &&
      normalizeName(
        [recipe.title, recipe.description, ...recipe.tags].join(" "),
      ).includes(search),
  );
  return (
    <>
      <div className="page-heading library-heading">
        <h1>Mes recettes</h1>
        {!hasDraft && page.items.length > 0 && (
          <button className="primary" disabled={busy} onClick={newRecipe}>
            Ajouter une recette
          </button>
        )}
      </div>
      {hasDraft && (
        <div className="notice">
          <strong>Un brouillon est en cours.</strong>
          <button className="secondary" onClick={resume} disabled={busy}>
            Reprendre le brouillon
          </button>
        </div>
      )}
      {page.items.length === 0 && !page.nextCursor ? (
        <section className="paper empty-library">
          <h2>Votre livre est vide.</h2>
          {!hasDraft && (
            <button className="primary" disabled={busy} onClick={newRecipe}>
              Ajouter votre première recette
            </button>
          )}
        </section>
      ) : (
        <>
          <div className="library-tools">
            <label>
              Rechercher dans les recettes affichées
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                checked={favourites}
                onChange={(event) => setFavourites(event.target.checked)}
              />
              Favoris seulement
            </label>
          </div>
          {recipes.length ? (
            <div className="recipe-grid">
              {recipes.map((recipe) => (
                <button
                  key={recipe.id}
                  className="recipe-card"
                  disabled={busy}
                  onClick={() => open(recipe.id)}
                >
                  <h2>
                    {recipe.title}
                    {recipe.favourite ? " ♥" : ""}
                  </h2>
                  {recipe.description && <p>{recipe.description}</p>}
                  {recipe.tags.length > 0 && (
                    <p className="tags">{recipe.tags.join(" · ")}</p>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <p>Aucune recette affichée ne correspond.</p>
          )}
          {page.nextCursor && (
            <button className="secondary" disabled={busy} onClick={more}>
              Afficher plus de recettes
            </button>
          )}
        </>
      )}
    </>
  );
}

export function RecipeDetails({
  recipe,
  kitchen,
  busy,
  back,
  edit,
  remove,
  reload,
}: {
  recipe: StoredRecipe;
  kitchen: Kitchen;
  busy: boolean;
  back: () => void;
  edit: () => void;
  remove: () => Promise<void>;
  reload: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState("");
  const refs = recipeIngredientReferences(editorRecipe(recipe), kitchen);
  const convert = canConvertPreparationTemperatures(recipe.steps);
  return (
    <>
      <button className="text-button back" onClick={back} disabled={busy}>
        ← Mes recettes
      </button>
      <div className="page-heading">
        <div>
          <h1>
            {recipe.title}
            {recipe.favourite ? " ♥" : ""}
          </h1>
          <p>{recipe.tags.join(" · ")}</p>
        </div>
        <button className="primary" disabled={busy} onClick={edit}>
          Modifier la recette
        </button>
      </div>
      {recipe.description && (
        <p className="recipe-intro preserve">{recipe.description}</p>
      )}
      <div className="paper form-stack">
        <h2>Ingrédients</h2>
        <p>
          {recipe.portions} {recipe.portions === 1 ? "portion" : "portions"}
        </p>
        <ul>
          {recipe.ingredients.map((line) => (
            <li key={line.id}>
              {
                kitchen.ingredients.find(
                  (ingredient) => ingredient.id === line.ingredientId,
                )?.name
              }
              {" · "}
              {line.kind === "taste"
                ? "Au goût"
                : quantityText(line, kitchen.preferences.rounding)}
            </li>
          ))}
        </ul>
        <h2>Préparation</h2>
        <ol>
          {recipe.steps.map((step) => (
            <li key={step.id}>
              <InstructionView
                step={step}
                ingredients={refs}
                preferences={kitchen.preferences}
                convertTemperatures={convert}
              />
            </li>
          ))}
        </ol>
        {recipe.notes && (
          <>
            <h2>Notes</h2>
            <p className="preserve">{recipe.notes}</p>
          </>
        )}
        {recipe.source && (
          <>
            <h2>Source ou auteur</h2>
            <p className="preserve">{recipe.source}</p>
          </>
        )}
        <button
          className="text-button danger"
          onClick={() => setConfirming(true)}
          disabled={busy}
        >
          Supprimer la recette
        </button>
      </div>
      {confirming && (
        <Modal
          title="Supprimer cette recette ?"
          onClose={() => {
            if (!busy) setConfirming(false);
          }}
        >
          <p>Cette action est définitive.</p>
          <ErrorText>{failure}</ErrorText>
          <div className="actions">
            <button
              className="secondary"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              Annuler
            </button>
            {failure ? (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setConfirming(false);
                  reload();
                }}
              >
                Charger la dernière copie
              </button>
            ) : (
              <button
                className="danger-button"
                disabled={busy}
                onClick={() =>
                  void remove().catch((error: Error) =>
                    setFailure(error.message),
                  )
                }
              >
                Supprimer
              </button>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
