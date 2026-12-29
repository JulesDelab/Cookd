import { useRef, useState } from "react";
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
  onCreate: (ingredient: Ingredient) => Promise<void | Ingredient>;
  entry?: boolean;
}) {
  const selected = ingredients.find((ingredient) => ingredient.id === value);
  const label = entry ? "Nouvel ingrédient" : `Ingrédient ${index + 1}`;
  return (
    <IngredientSearchInput
      id={id}
      ingredients={ingredients}
      ingredientId={value}
      itemName={selected?.name ?? ""}
      label={label}
      invalid={invalid}
      placeholder={entry ? label : "Nom de l’ingrédient"}
      onSelect={(ingredient) => onSelect(ingredient.id, ingredient)}
      onCreate={onCreate}
    />
  );
}

export function IngredientSearchInput({
  id,
  ingredients,
  ingredientId,
  itemName,
  label,
  placeholder,
  invalid,
  disabled,
  onSelect,
  onCreate,
  onFreeText,
}: {
  id: string;
  ingredients: Ingredient[];
  ingredientId: string | null;
  itemName: string;
  label: string;
  placeholder: string;
  invalid?: boolean;
  disabled?: boolean;
  onSelect: (ingredient: Ingredient) => void;
  onCreate: (ingredient: Ingredient) => Promise<void | Ingredient>;
  onFreeText?: {
    action: string;
    save: (name: string) => void;
  };
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState<string>();
  const creatingIngredient = useRef(false);
  const name = query.trim();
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
  const options = suggestions.map((ingredient) => ({
    key: ingredient.id,
    label: ingredient.name,
    select: () => choose(ingredient),
  }));
  const templateIsExact = ({ name }: { name: string }) =>
    foldName(name) === term;
  const templateOptions = templates
    .filter((template) => !onFreeText || !templateIsExact(template))
    .map(({ name }) => ({
      key: name,
      label: "+ " + name,
      select: () => startCreating(name),
    }));
  if (!onFreeText) options.push(...templateOptions);
  if (onFreeText && name && (name !== itemName || ingredientId)) {
    options.push({
      key: "free-text",
      label: `${onFreeText.action} « ${name} »`,
      select: () => {
        setOpen(false);
        onFreeText.save(name);
      },
    });
  }
  if (term && !exact && (onFreeText || !templates.some(templateIsExact)))
    options.push({
      key: "create",
      label: `+ Créer « ${name} »`,
      select: () => startCreating(name),
    });
  if (onFreeText) options.push(...templateOptions);

  function choose(ingredient: Ingredient) {
    setOpen(false);
    onSelect(ingredient);
  }
  function startCreating(name: string) {
    setOpen(false);
    setCreating(name);
  }

  return (
    <>
      <IngredientNameInput
        id={id}
        open={open && !disabled}
        setOpen={setOpen}
        options={options}
        aria-label={label}
        aria-invalid={invalid}
        disabled={disabled}
        maxLength={250}
        placeholder={placeholder}
        title={onFreeText ? itemName || undefined : undefined}
        value={open && !disabled ? query : itemName}
        onFocus={() => setQuery(itemName)}
        onBlur={() => {
          if (
            !disabled &&
            open &&
            exact &&
            exact.id !== ingredientId &&
            (!onFreeText || name !== itemName)
          )
            choose(exact);
        }}
        onChange={setQuery}
        onEnter={() => {
          if (!open || disabled) return;
          if (exact) choose(exact);
          else if (onFreeText && name) {
            setOpen(false);
            if (name !== itemName) onFreeText.save(name);
          } else if (term) startCreating(name);
        }}
      />
      {creating !== undefined && (
        <Modal
          title="Nouvel ingrédient"
          className="cookbook-dialog"
          onClose={() => {
            if (!creatingIngredient.current) setCreating(undefined);
          }}
        >
          <IngredientEditor
            name={creating}
            defaultUnit={
              templates.find(({ name }) => name === creating)?.defaultUnit
            }
            onCancel={() => setCreating(undefined)}
            onSave={async (ingredient) => {
              creatingIngredient.current = true;
              try {
                const saved = await onCreate(ingredient);
                setCreating(undefined);
                choose(saved ?? ingredient);
              } finally {
                creatingIngredient.current = false;
              }
            }}
          />
        </Modal>
      )}
    </>
  );
}
