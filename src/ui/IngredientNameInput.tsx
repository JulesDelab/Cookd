import { useEffect, useState, type ComponentProps } from "react";
import {
  foldName,
  ingredientNames,
  matches,
  matchesIngredientName,
} from "../domain/ingredients";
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
    if (matchesIngredientName(query, ingredient)) exact.push(ingredient);
    else if (
      ingredientNames(ingredient).some((name) =>
        foldName(name).startsWith(term),
      )
    )
      prefixes.push(ingredient);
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

type Option = {
  key: string;
  label: string;
  detail?: string;
  select: () => void;
};

export function IngredientNameInput({
  id,
  open,
  setOpen,
  options,
  onChange,
  onFocus,
  onBlur,
  onEnter,
  listLabel = "Suggestions d’ingrédients",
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
  listLabel?: string;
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
  | "onPaste"
  | "aria-label"
  | "aria-invalid"
  | "aria-required"
  | "aria-describedby"
>) {
  const [activeKey, setActiveKey] = useState<string>();
  const active = options.findIndex(({ key }) => key === activeKey);
  const expanded = open && options.length > 0;

  useEffect(() => {
    if (expanded && active >= 0)
      document
        .getElementById(`${id}-option-${active}`)
        ?.scrollIntoView({ block: "nearest" });
  }, [active, expanded, id]);

  function close() {
    setOpen(false);
    setActiveKey(undefined);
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
          setActiveKey(undefined);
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
            const next =
              active < 0
                ? direction === 1
                  ? 0
                  : options.length - 1
                : (active + direction + options.length) % options.length;
            setActiveKey(options[next].key);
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
          className="dropdown-panel cookbook-suggestions"
          id={`${id}-list`}
          role="listbox"
          aria-label={listLabel}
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
              {option.detail && (
                <>
                  {" "}
                  <span className="grocery-suggestion-type">
                    {option.detail}
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
