import { useEffect, useState, type ComponentProps } from "react";
import { foldName, matches } from "../domain/ingredients";
import type { Ingredient } from "../domain/model";

const suggestionLimit = 6;

export function ingredientNameMatches(
  query: string,
  ingredients: Ingredient[],
) {
  const term = foldName(query);
  if (!term) return ingredients.slice(0, suggestionLimit);

  const exact: Ingredient[] = [];
  const prefixes: Ingredient[] = [];
  const remaining: Ingredient[] = [];
  for (const ingredient of ingredients) {
    const name = foldName(ingredient.name);
    if (name === term) exact.push(ingredient);
    else if (name.startsWith(term)) prefixes.push(ingredient);
    else remaining.push(ingredient);
  }

  const direct = [...exact, ...prefixes];
  const fuzzySlots = suggestionLimit - direct.length;
  if (fuzzySlots <= 0) return direct;
  return [
    ...direct,
    ...matches(query, remaining)
      .slice(0, fuzzySlots)
      .map(({ ingredient }) => ingredient),
  ];
}

type Option = { key: string; label: string; select: () => void };

export function IngredientNameInput({
  id,
  open,
  setOpen,
  options,
  onChange,
  onFocus,
  onBlur,
  onEnter,
  openOnFocus = true,
  ...input
}: {
  id: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  options: Option[];
  onChange: (text: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onEnter?: () => void;
  openOnFocus?: boolean;
} & Pick<
  ComponentProps<"input">,
  | "ref"
  | "value"
  | "disabled"
  | "title"
  | "placeholder"
  | "autoFocus"
  | "maxLength"
  | "aria-label"
  | "aria-invalid"
  | "aria-required"
  | "aria-describedby"
>) {
  const [active, setActive] = useState(-1);
  const expanded = open && options.length > 0;

  useEffect(() => {
    if (expanded && active >= 0)
      document
        .getElementById(`${id}-option-${active}`)
        ?.scrollIntoView({ block: "nearest" });
  }, [active, expanded, id]);

  function close() {
    setOpen(false);
    setActive(-1);
  }

  function select(option: Option) {
    close();
    option.select();
  }

  return (
    <div className="cookbook-ingredient-input">
      <input
        {...input}
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? `${id}-list` : undefined}
        aria-activedescendant={
          expanded && options[active] ? `${id}-option-${active}` : undefined
        }
        onFocus={() => {
          onFocus?.();
          if (openOnFocus) setOpen(true);
        }}
        onBlur={() => {
          onBlur?.();
          close();
        }}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const { key } = event;
          if (key === "Escape" && open) {
            event.preventDefault();
            close();
          } else if (
            (key === "ArrowDown" || key === "ArrowUp") &&
            options.length
          ) {
            event.preventDefault();
            setOpen(true);
            const direction = key === "ArrowDown" ? 1 : -1;
            setActive((current) =>
              current < 0
                ? direction === 1
                  ? 0
                  : options.length - 1
                : (current + direction + options.length) % options.length,
            );
          } else if (key === "Enter") {
            if (expanded && options[active]) {
              event.preventDefault();
              select(options[active]);
            } else if (onEnter) {
              event.preventDefault();
              onEnter();
            }
          }
        }}
      />
      {expanded && (
        <ul
          className="cookbook-suggestions"
          id={`${id}-list`}
          role="listbox"
          aria-label="Suggestions d’ingrédients"
        >
          {options.map((option, index) => (
            <li
              key={option.key}
              id={`${id}-option-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => select(option)}
            >
              {option.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
