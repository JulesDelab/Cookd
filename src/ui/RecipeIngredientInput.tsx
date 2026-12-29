import { useState } from "react";
import { ingredientSuggestions } from "../app/suggestions";
import { foldName } from "../domain/ingredients";
import type { Ingredient } from "../domain/model";
import { IngredientEditor } from "./IngredientPicker";
import {
  IngredientNameInput,
  ingredientNameMatches,
} from "./IngredientNameInput";
import { Modal } from "./common";

export function RecipeIngredientInput({
  id,
  index,
  ingredients,
  value,
  invalid,
  onSelect,
  onCreate,
  entry = false,
}: {
  id: string;
  index: number;
  ingredients: Ingredient[];
  value: string;
  invalid: boolean;
  onSelect: (id: string, ingredient?: Ingredient) => void;
  onCreate: (ingredient: Ingredient) => Promise<void>;
  entry?: boolean;
}) {
  const selected = ingredients.find((ingredient) => ingredient.id === value);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState<string>();
  const term = foldName(query);
  const exact = term && ingredients.find(({ name }) => foldName(name) === term);
  const suggestions = ingredientNameMatches(query, ingredients);
  const templates = ingredientSuggestions.filter(
    ({ name }) =>
      foldName(name).includes(term) &&
      !ingredients.some(
        (ingredient) => foldName(ingredient.name) === foldName(name),
      ),
  );
  const options = [
    ...suggestions.map((ingredient) => ({
      key: ingredient.id,
      label: ingredient.name,
      select: () => choose(ingredient.id),
    })),
    ...templates.map(({ name }) => ({
      key: name,
      label: "+ " + name,
      select: () => startCreating(name),
    })),
  ];
  if (term && !exact && !templates.some(({ name }) => foldName(name) === term))
    options.push({
      key: "create",
      label: `+ Créer « ${query.trim()} »`,
      select: () => startCreating(query.trim()),
    });
  function choose(next: string) {
    setOpen(false);
    onSelect(next);
  }
  function startCreating(name: string) {
    setOpen(false);
    setCreating(name);
  }

  return (
    <>
      <IngredientNameInput
        id={id}
        open={open}
        setOpen={setOpen}
        options={options}
        aria-label={entry ? "Nouvel ingrédient" : `Ingrédient ${index + 1}`}
        aria-invalid={invalid}
        maxLength={250}
        placeholder={entry ? "Nouvel ingrédient" : "Nom de l’ingrédient"}
        value={open ? query : (selected?.name ?? "")}
        onFocus={() => setQuery(selected?.name ?? "")}
        onBlur={() => {
          if (open && exact && exact.id !== value) choose(exact.id);
        }}
        onChange={setQuery}
        onEnter={() => {
          if (open && exact) choose(exact.id);
          else if (open && term) startCreating(query.trim());
        }}
      />
      {creating !== undefined && (
        <Modal
          title="Nouvel ingrédient"
          className="cookbook-dialog"
          onClose={() => setCreating(undefined)}
        >
          <IngredientEditor
            name={creating}
            defaultUnit={
              templates.find(({ name }) => name === creating)?.defaultUnit
            }
            onCancel={() => setCreating(undefined)}
            onSave={async (ingredient) => {
              await onCreate(ingredient);
              setCreating(undefined);
              onSelect(ingredient.id, ingredient);
            }}
          />
        </Modal>
      )}
    </>
  );
}
