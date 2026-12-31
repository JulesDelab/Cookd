import { useState } from "react";
import { ingredientNameKey, ingredientNames } from "../domain/ingredients";
import { parseAmount, unitLabel } from "../domain/model";
import { errorMessage } from "../messages";
import { ErrorText, Modal } from "../ui/common";
import { IngredientEditor } from "../ui/IngredientPicker";
import { editorIngredient, type Ingredient } from "./schema";

type SaveIngredient = (
  next: ReturnType<typeof editorIngredient>,
  expected?: Ingredient,
) => Promise<Ingredient>;

export function IngredientManagement({
  ingredients,
  busy,
  back,
  saveIngredient,
  deleteIngredient,
}: {
  ingredients: Ingredient[];
  busy: boolean;
  back: () => void;
  saveIngredient: SaveIngredient;
  deleteIngredient: (ingredient: Ingredient) => Promise<void>;
}) {
  const [adding, setAdding] = useState(false);
  const [expanded, setExpanded] = useState<string>();
  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState<string>();
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const selectedForDeletion = ingredients.find(({ id }) => id === deleting);
  const term = ingredientNameKey(query);
  const rows = ingredients.filter((ingredient) =>
    ingredientNames(ingredient).some((name) =>
      ingredientNameKey(name).includes(term),
    ),
  );

  return (
    <section className="cookbook provisions-page ingredient-management">
      <button type="button" className="provisions-back" onClick={back}>
        ← Retour au garde-manger
      </button>
      <div className="cookbook-heading cookbook-page-heading">
        <h1>Gérer les ingrédients</h1>
        <button
          type="button"
          className="provisions-pill provisions-primary"
          disabled={busy}
          onClick={() => setAdding(true)}
        >
          + Ajouter un ingrédient
        </button>
      </div>
      <input
        type="search"
        className="provisions-search"
        aria-label="Chercher un ingrédient"
        placeholder="Chercher un ingrédient"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div>
        <div className="ingredient-management-columns ingredient-management-labels">
          <span>Ingrédient</span>
          <span>Unité par défaut</span>
        </div>
        <ul className="provisions-list ingredient-management-list">
          {rows.map((ingredient) => {
            const open = expanded === ingredient.id;
            return (
              <li key={ingredient.id}>
                <div className="ingredient-management-columns ingredient-management-row">
                  <span className="ingredient-management-name">
                    {ingredient.name}
                    {!!ingredient.aliases?.length && (
                      <small>Aussi : {ingredient.aliases.join(", ")}</small>
                    )}
                    {ingredient.packageAmount !== null && (
                      <small>
                        1 emballage = {ingredient.packageAmount}{" "}
                        {unitLabel(ingredient.defaultUnit)}
                      </small>
                    )}
                  </span>
                  <span className="ingredient-management-unit">
                    {unitLabel(ingredient.defaultUnit)}
                  </span>
                  <button
                    type="button"
                    className="ingredient-management-toggle"
                    aria-label={`${open ? "Fermer" : "Modifier"} : ${ingredient.name}`}
                    aria-expanded={open}
                    aria-controls={
                      open ? `ingredient-settings-${ingredient.id}` : undefined
                    }
                    disabled={busy}
                    onClick={() =>
                      setExpanded(open ? undefined : ingredient.id)
                    }
                  >
                    {open ? "Fermer" : "Modifier"}
                  </button>
                </div>
                {open && (
                  <IngredientSettings
                    ingredient={ingredient}
                    ingredients={ingredients}
                    saveIngredient={saveIngredient}
                    onDelete={() => {
                      setDeleteError("");
                      setDeleting(ingredient.id);
                    }}
                  />
                )}
              </li>
            );
          })}
        </ul>
        {!rows.length && (
          <p className="provisions-hint">
            {ingredients.length
              ? "Aucun ingrédient trouvé."
              : "Aucun ingrédient enregistré."}
          </p>
        )}
      </div>
      {adding && (
        <Modal
          className="cookbook-dialog"
          title="Ajouter un ingrédient"
          onClose={() => setAdding(false)}
        >
          <IngredientEditor
            onCancel={() => setAdding(false)}
            onSave={async (value) => {
              await saveIngredient(value);
              setAdding(false);
            }}
          />
        </Modal>
      )}
      {selectedForDeletion && (
        <Modal
          className="cookbook-dialog"
          title="Supprimer l’ingrédient ?"
          onClose={() => {
            if (!deletingBusy) setDeleting(undefined);
          }}
        >
          <p>Supprimer « {selectedForDeletion.name} » du catalogue ?</p>
          <ErrorText>{deleteError}</ErrorText>
          <div className="actions">
            <button
              type="button"
              className="ghost-button"
              data-autofocus
              disabled={deletingBusy}
              onClick={() => setDeleting(undefined)}
            >
              Annuler
            </button>
            <button
              type="button"
              className="text-button danger"
              disabled={deletingBusy}
              onClick={async () => {
                setDeletingBusy(true);
                setDeleteError("");
                try {
                  await deleteIngredient(selectedForDeletion);
                  setDeleting(undefined);
                  setExpanded(undefined);
                } catch (error) {
                  setDeleteError(errorMessage(error));
                } finally {
                  setDeletingBusy(false);
                }
              }}
            >
              Confirmer la suppression
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

function IngredientSettings({
  ingredient,
  ingredients,
  saveIngredient,
  onDelete,
}: {
  ingredient: Ingredient;
  ingredients: Ingredient[];
  saveIngredient: SaveIngredient;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [quantity, setQuantity] = useState(
    ingredient.packageAmount?.toString() ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const aliases = ingredient.aliases ?? [];

  async function save(nextAliases?: string[]) {
    if (busy) return false;
    const amount = quantity.trim() ? parseAmount(quantity) : null;
    if (quantity.trim() && (amount === null || amount > 1e12)) {
      setError("Entrez une quantité par emballage supérieure à zéro.");
      return false;
    }
    if (!nextAliases && amount === ingredient.packageAmount) return true;
    setBusy(true);
    setError("");
    try {
      await saveIngredient(
        {
          ...editorIngredient(ingredient),
          ...(nextAliases ? { aliases: nextAliases } : {}),
          packageAmount: amount,
        },
        ingredient,
      );
      setQuantity(amount?.toString() ?? "");
      return true;
    } catch (error) {
      setError(errorMessage(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addAlias() {
    if (!draft.trim() || busy) return;
    const key = ingredientNameKey(draft);
    if (!key) {
      setError("Entrez un autre nom pour l’ingrédient.");
      return;
    }
    const existing = ingredients.find((item) =>
      ingredientNames(item).some((name) => ingredientNameKey(name) === key),
    );
    if (existing) {
      setError(`Déjà reconnu pour « ${existing.name} ».`);
      return;
    }
    if (aliases.length >= 100) {
      setError("Cet ingrédient a déjà 100 autres noms.");
      return;
    }
    if (await save([...aliases, draft.trim()])) setDraft("");
  }

  return (
    <div
      id={`ingredient-settings-${ingredient.id}`}
      className="ingredient-management-settings"
    >
      <form
        className="ingredient-management-aliases"
        onSubmit={(event) => {
          event.preventDefault();
          void addAlias();
        }}
      >
        <span>Autres noms reconnus</span>
        {aliases.map((alias) => (
          <button
            key={alias}
            type="button"
            className="provisions-pill provisions-outline"
            aria-label={`Retirer le nom ${alias}`}
            disabled={busy}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void save(aliases.filter((name) => name !== alias))}
          >
            {alias} ×
          </button>
        ))}
        <input
          aria-label="Autre nom"
          placeholder="Autre nom"
          value={draft}
          maxLength={250}
          readOnly={busy}
          onChange={(event) => {
            setDraft(event.target.value);
            setError("");
          }}
        />
        <button
          className="provisions-pill provisions-add-button"
          disabled={busy}
          onMouseDown={(event) => event.preventDefault()}
        >
          + Ajouter
        </button>
        <ErrorText>{error}</ErrorText>
      </form>
      <div className="ingredient-management-package">
        <span>Format habituel</span>
        <span>1 emballage =</span>
        <input
          aria-label="Quantité dans un format"
          placeholder="Quantité"
          inputMode="decimal"
          maxLength={250}
          value={quantity}
          readOnly={busy}
          onChange={(event) => {
            setQuantity(event.target.value);
            setError("");
          }}
          onBlur={() => void save()}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing)
              event.currentTarget.blur();
          }}
        />
        <span>{unitLabel(ingredient.defaultUnit)}</span>
      </div>
      <button
        type="button"
        className="text-button danger ingredient-management-delete"
        disabled={busy}
        onClick={onDelete}
      >
        Supprimer l’ingrédient
      </button>
    </div>
  );
}
