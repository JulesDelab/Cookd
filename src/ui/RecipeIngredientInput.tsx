import { useEffect, useState } from "react";
import { ingredientSuggestions } from "../app/suggestions";
import { foldName, matches } from "../domain/ingredients";
import type { Ingredient } from "../domain/model";
import { IngredientEditor } from "./IngredientPicker";
import { Modal } from "./common";

export function RecipeIngredientInput({
  id,
  index,
  ingredients,
  value,
  invalid,
  onSelect,
  onCreate,
}: {
  id: string;
  index: number;
  ingredients: Ingredient[];
  value: string;
  invalid: boolean;
  onSelect: (id: string, ingredient?: Ingredient) => void;
  onCreate: (ingredient: Ingredient) => Promise<void>;
}) {
  const selected = ingredients.find((ingredient) => ingredient.id === value);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [creating, setCreating] = useState<string>();
  const term = foldName(query);
  const exact = term && ingredients.find(({ name }) => foldName(name) === term);
  const suggestions = term
    ? matches(query, ingredients).map(({ ingredient }) => ingredient)
    : ingredients.slice(0, 6);
  if (exact && !suggestions.some(({ id }) => id === exact.id))
    suggestions.unshift(exact);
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
  const expanded = open && !!options.length;

  useEffect(() => {
    if (expanded && active >= 0)
      document
        .getElementById(id + "-option-" + active)
        ?.scrollIntoView({ block: "nearest" });
  }, [active, expanded, id]);

  function choose(next: string) {
    setOpen(false);
    setActive(-1);
    onSelect(next);
  }
  function startCreating(name: string) {
    setOpen(false);
    setActive(-1);
    setCreating(name);
  }

  return (
    <div className="cookbook-ingredient-input">
      <input
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? id + "-list" : undefined}
        aria-activedescendant={
          expanded && options[active] ? id + "-option-" + active : undefined
        }
        aria-label={`Ingrédient ${index + 1}`}
        aria-invalid={invalid}
        maxLength={250}
        placeholder="Nom de l’ingrédient"
        value={open ? query : (selected?.name ?? "")}
        onFocus={() => {
          setQuery(selected?.name ?? "");
          setOpen(true);
        }}
        onBlur={() => {
          if (open && exact && exact.id !== value) choose(exact.id);
          setOpen(false);
          setActive(-1);
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.preventDefault();
            setOpen(false);
            setActive(-1);
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!options.length) return;
            setOpen(true);
            setActive((current) =>
              current < 0
                ? event.key === "ArrowDown"
                  ? 0
                  : options.length - 1
                : (current +
                    (event.key === "ArrowDown" ? 1 : -1) +
                    options.length) %
                  options.length,
            );
          } else if (event.key === "Enter") {
            event.preventDefault();
            if (expanded && options[active]) options[active].select();
            else if (open && exact) choose(exact.id);
            else if (open && term) startCreating(query.trim());
          }
        }}
      />
      {expanded && (
        <ul
          className="cookbook-suggestions"
          id={id + "-list"}
          role="listbox"
          aria-label="Suggestions d’ingrédients"
        >
          {options.map((option, index) => (
            <li
              key={option.key}
              id={id + "-option-" + index}
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => event.preventDefault()}
              onClick={option.select}
            >
              {option.label}
            </li>
          ))}
        </ul>
      )}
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
    </div>
  );
}
