import { useState, type FormEvent } from "react";
import { foldName, matchesIngredientName } from "../domain/ingredients";
import {
  id,
  unitLabel,
  type Ingredient,
  type Kitchen,
  type PantryItem,
  type Quantity,
} from "../domain/model";
import { errorMessage } from "../messages";
import { ErrorText } from "./common";
import {
  IngredientNameInput,
  ingredientNameMatches,
} from "./IngredientNameInput";
import { QuantityDialog } from "./RecipeQuantity";

const nameId = "pantry-add-name";
const quantityLabel = ({ amount, unit }: Quantity) =>
  amount === null
    ? "Quantité"
    : amount.toLocaleString("fr-CA", { maximumSignificantDigits: 12 }) +
      " " +
      unitLabel(unit, amount);
const amountId = (ingredientId: string, index: number) =>
  `pantry-amount-${ingredientId}-${index}`;
const focus = (id: string) =>
  requestAnimationFrame(() => document.getElementById(id)?.focus());

export function PantryHeading({
  manage,
  busy,
}: {
  manage: () => void;
  busy: boolean;
}) {
  return (
    <div className="cookbook-heading cookbook-page-heading">
      <h1>Garde-manger</h1>
      <button
        type="button"
        className="ghost-button"
        onClick={manage}
        disabled={busy}
      >
        Gérer les ingrédients
      </button>
    </div>
  );
}

type PantryEdit = {
  ingredient: Ingredient;
  creating?: boolean;
  target?: { quantities: Quantity[]; index: number };
};

function stockQuantities(item: PantryItem, ingredient: Ingredient): Quantity[] {
  if (item.mode === "availability")
    return [
      {
        amount: item.availability === "unavailable" ? 0 : null,
        unit: ingredient.defaultUnit,
      },
    ];
  return item.inStock === false
    ? item.quantities.map((quantity) => ({ ...quantity, amount: 0 }))
    : item.quantities;
}

export function Pantry({
  ingredients,
  stock,
  preferences,
  save,
  remove,
}: {
  ingredients: Ingredient[];
  stock: PantryItem[];
  preferences: Kitchen["preferences"];
  save: (item: PantryItem, ingredient?: Ingredient) => Promise<void>;
  remove: (ingredientId: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [chosenId, setChosenId] = useState<string>();
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<PantryEdit>();
  const [removing, setRemoving] = useState<string>();
  const [error, setError] = useState("");
  const byId = new Map(
    ingredients.map((ingredient) => [ingredient.id, ingredient]),
  );
  const options = name.trim() ? ingredientNameMatches(name, ingredients) : [];
  const rows = stock
    .flatMap((item) => {
      const ingredient = byId.get(item.ingredientId);
      return ingredient ? [{ item, ingredient }] : [];
    })
    .sort((a, b) =>
      a.ingredient.name.localeCompare(b.ingredient.name, "fr-CA"),
    );

  function add(event?: FormEvent) {
    event?.preventDefault();
    if (edit || !name.trim()) return;
    if (!foldName(name)) {
      setError("Entrez le nom de l’ingrédient.");
      return;
    }
    const chosen = chosenId && byId.get(chosenId);
    const matches = chosen
      ? [chosen]
      : ingredients.filter((ingredient) =>
          matchesIngredientName(name, ingredient),
        );
    if (matches.length > 1) {
      setError("Choisissez un ingrédient dans les suggestions.");
      return;
    }
    const existing = matches[0];
    if (existing && stock.some((item) => item.ingredientId === existing.id)) {
      setError("Cet ingrédient est déjà dans le garde-manger.");
      return;
    }
    setError("");
    setOpen(false);
    setEdit({
      ingredient: existing ?? {
        id: id(),
        name: name.trim(),
        defaultUnit: "g",
        packageAmount: null,
        conversionRates: [],
      },
      creating: !existing,
    });
  }

  async function removeStock(ingredientId: string) {
    if (removing) return;
    setRemoving(ingredientId);
    setError("");
    try {
      await remove(ingredientId);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setRemoving(undefined);
    }
  }

  const initial = edit?.target?.quantities[edit.target.index];

  function closeQuantity() {
    if (!edit) return;
    setEdit(undefined);
    focus(
      edit.target ? amountId(edit.ingredient.id, edit.target.index) : nameId,
    );
  }

  return (
    <>
      <ol className="provisions-list">
        {rows.map(({ item, ingredient }, index) => {
          const quantities = stockQuantities(item, ingredient);
          return (
            <li className="provisions-stock" key={ingredient.id}>
              <span className="cookbook-row-number" aria-hidden="true">
                {index + 1}
              </span>
              <span className="provisions-name">{ingredient.name}</span>
              <div className="provisions-quantities">
                {quantities.map((quantity, position) => (
                  <button
                    key={position}
                    id={amountId(ingredient.id, position)}
                    type="button"
                    className="cookbook-quantity"
                    aria-label={`Quantité · ${ingredient.name} · ${quantityLabel(quantity)}${quantities.length > 1 ? ` (${position + 1})` : ""}`}
                    aria-haspopup="dialog"
                    disabled={removing === ingredient.id}
                    onClick={() => {
                      setError("");
                      setEdit({
                        ingredient,
                        target: { quantities, index: position },
                      });
                    }}
                  >
                    {quantityLabel(quantity)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="cookbook-remove-row"
                aria-label={`Retirer : ${ingredient.name}`}
                disabled={!!removing}
                onClick={() => void removeStock(ingredient.id)}
              >
                ×
              </button>
            </li>
          );
        })}
      </ol>
      <form className="provisions-add" onSubmit={(event) => add(event)}>
        <IngredientNameInput
          id={nameId}
          aria-label="Nom de l’ingrédient"
          placeholder="Ingrédient"
          value={name}
          maxLength={250}
          open={open}
          openOnFocus={false}
          setOpen={setOpen}
          onChange={(value) => {
            setName(value);
            setChosenId(undefined);
            setError("");
          }}
          onEnter={() => add()}
          options={options.map((ingredient) => ({
            key: ingredient.id,
            label: ingredient.name,
            select: () => {
              setName(ingredient.name);
              setChosenId(ingredient.id);
            },
          }))}
        />
        <button
          className="provisions-pill provisions-add-button"
          aria-haspopup="dialog"
        >
          + Ajouter
        </button>
      </form>
      <ErrorText>{error}</ErrorText>
      {edit && (
        <QuantityDialog
          title={"Quantité · " + edit.ingredient.name}
          initial={{
            value: initial?.amount?.toString() ?? "",
            unit: initial?.unit ?? edit.ingredient.defaultUnit,
          }}
          ingredient={edit.ingredient}
          creatingIngredient={edit.creating}
          preferences={preferences}
          mode="pantry"
          onClose={closeQuantity}
          onSave={async ({ quantity, ingredient }) => {
            const quantities = edit.target
              ? edit.target.quantities.map((current, index) =>
                  index === edit.target!.index ? quantity : current,
                )
              : [quantity];
            await save(
              {
                ingredientId: edit.ingredient.id,
                mode: "measured",
                quantities,
              },
              ingredient,
            );
            if (!edit.target) {
              setName("");
              setChosenId(undefined);
            }
            closeQuantity();
          }}
        />
      )}
    </>
  );
}
