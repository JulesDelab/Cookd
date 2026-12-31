import { useEffect, useRef, useState } from "react";
import { errorMessage } from "../messages";
import type { RecipeSummary } from "../app/schema";
import { ingredientSuggestions } from "../app/suggestions";
import { foldName, matchesIngredientName } from "../domain/ingredients";
import type { Ingredient } from "../domain/model";
import { IngredientEditor } from "./IngredientPicker";
import {
  IngredientNameInput,
  ingredientNameMatches,
} from "./IngredientNameInput";
import { ErrorText, Modal } from "./common";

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
  descriptionId,
  onSelect,
  onCreate,
  onFreeText,
  onPasteList,
  recipePicker,
}: {
  id: string;
  ingredients: Ingredient[];
  ingredientId: string | null;
  itemName: string;
  label: string;
  placeholder: string;
  invalid?: boolean;
  disabled?: boolean;
  descriptionId?: string;
  onSelect: (ingredient: Ingredient) => void;
  onCreate: (ingredient: Ingredient) => Promise<void | Ingredient>;
  onFreeText?: {
    action: string;
    save: (name: string) => void;
    allowUnchanged?: boolean;
  };
  onPasteList?: (text: string) => void;
  recipePicker?: {
    search: (query: string) => Promise<RecipeSummary[]>;
    select: (recipe: RecipeSummary) => void;
  };
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState<string>();
  const creatingIngredient = useRef(false);
  const searchRecipes = recipePicker?.search;
  const [recipeResults, setRecipeResults] = useState<{
    query: string;
    recipes: RecipeSummary[];
    error?: string;
  }>();
  const name = query.trim();
  const term = foldName(query);
  const exactMatches = term
    ? ingredients.filter((ingredient) =>
        matchesIngredientName(query, ingredient),
      )
    : [];
  const exact =
    onFreeText && exactMatches.length !== 1 ? undefined : exactMatches[0];
  const suggestions = ingredientNameMatches(query, ingredients);
  const templates = ingredientSuggestions.filter(
    ({ name }) =>
      foldName(name).includes(term) &&
      !ingredients.some((ingredient) =>
        matchesIngredientName(name, ingredient),
      ),
  );
  const options = suggestions.map((ingredient) => ({
    key: ingredient.id,
    label: ingredient.name,
    detail: recipePicker ? "Ingrédient" : undefined,
    select: () => choose(ingredient),
  }));
  if (recipePicker && recipeResults?.query === name)
    options.push(
      ...recipeResults.recipes.map((recipe) => ({
        key: "recipe-" + recipe.id,
        label: recipe.title,
        detail: "Recette",
        select: () => recipePicker.select(recipe),
      })),
    );

  useEffect(() => {
    if (!searchRecipes || !open || disabled) return;
    let current = true;
    const timer = setTimeout(() => {
      void searchRecipes(name).then(
        (recipes) => {
          if (current) setRecipeResults({ query: name, recipes });
        },
        (error: unknown) => {
          if (current)
            setRecipeResults({
              query: name,
              recipes: [],
              error: errorMessage(error),
            });
        },
      );
    }, 160);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [searchRecipes, name, open, disabled]);
  const templateIsExact = ({ name }: { name: string }) =>
    foldName(name) === term;
  const templateOptions = templates
    .filter((template) => !onFreeText || !templateIsExact(template))
    .map(({ name }) => ({
      key: name,
      label: "+ " + name,
      detail: undefined,
      select: () => startCreating(name),
    }));
  if (!onFreeText) options.push(...templateOptions);
  if (
    onFreeText &&
    name &&
    (name !== itemName || ingredientId || onFreeText.allowUnchanged)
  ) {
    options.push({
      key: "free-text",
      label: `${onFreeText.action} « ${name} »`,
      detail: undefined,
      select: () => {
        setOpen(false);
        onFreeText.save(name);
      },
    });
  }
  if (
    term &&
    !exactMatches.length &&
    (onFreeText || !templates.some(templateIsExact))
  )
    options.push({
      key: "create",
      label: `+ Créer « ${name} »`,
      detail: undefined,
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
        listLabel={
          recipePicker ? "Suggestions d’ingrédients et de recettes" : undefined
        }
        aria-label={label}
        aria-invalid={invalid}
        aria-describedby={descriptionId}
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
        onPaste={
          onPasteList &&
          ((event) => {
            const text = event.clipboardData.getData("text/plain");
            if (!/[\r\n]/u.test(text)) return;
            event.preventDefault();
            setOpen(false);
            onPasteList(text);
          })
        }
        onEnter={() => {
          if (!open || disabled) return;
          if (exact) choose(exact);
          else if (onFreeText && name) {
            setOpen(false);
            if (name !== itemName || onFreeText.allowUnchanged)
              onFreeText.save(name);
          } else if (term) startCreating(name);
        }}
      />
      {open && recipeResults?.query === name && (
        <ErrorText>{recipeResults.error}</ErrorText>
      )}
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
