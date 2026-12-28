import { decimalText } from "../domain/display";

const prepIcon = new URL("../assets/icons/prep-time.svg", import.meta.url).href;
const cookIcon = new URL("../assets/icons/cook-time.svg", import.meta.url).href;
const portionsIcon = new URL("../assets/icons/portions.svg", import.meta.url)
  .href;
const ingredientsIcon = new URL(
  "../assets/icons/ingredients.svg",
  import.meta.url,
).href;
const cookbookSlots = ["top-right", "bottom-right", "top-left", "bottom-left"];

export function RecipeInformation({
  prepMinutes,
  cookMinutes,
  portions,
  ingredientCount,
  cookbook = false,
}: {
  prepMinutes?: number | null;
  cookMinutes?: number | null;
  portions: number;
  ingredientCount?: number | null;
  cookbook?: boolean;
}) {
  const prep = {
    icon: prepIcon,
    label: "Préparation",
    value: prepMinutes == null ? null : decimalText(prepMinutes) + "\u00a0min",
  };
  const cook = {
    icon: cookIcon,
    label: "Cuisson",
    value: cookMinutes == null ? null : decimalText(cookMinutes) + "\u00a0min",
  };
  const servings = {
    icon: portionsIcon,
    label: portions === 1 ? "Portion" : "Portions",
    value: decimalText(portions),
  };
  const ingredients = {
    icon: ingredientsIcon,
    label: ingredientCount === 1 ? "Ingrédient" : "Ingrédients",
    value: ingredientCount == null ? null : String(ingredientCount),
  };
  const items = (
    cookbook
      ? [servings, ingredients, prep, cook]
      : [prep, cook, servings, ingredients]
  ).filter(({ value }) => value !== null);
  return (
    <span
      className="recipe-information"
      role="group"
      aria-label="Informations de la recette"
    >
      {items.map(({ icon, label, value }, index) => (
        <span
          className="recipe-information-item"
          data-fact-slot={cookbook ? cookbookSlots[index] : undefined}
          key={icon}
        >
          <img src={icon} alt="" width={24} height={24} />
          <span>
            <span className="recipe-information-label">{label}</span>
            <span className="recipe-information-value">{value}</span>
          </span>
        </span>
      ))}
    </span>
  );
}
