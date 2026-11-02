import {
  type Recipe,
  type Kitchen,
  positive,
  displayNumber,
} from "../domain/model";
import { type RecipeInformationValues } from "../domain/recipeInformation";
import { decimalText, temperatureText } from "../domain/display";

const iconPaths = {
  time: "M8,20h8V17q0-1.65-1.17-2.83T12,13T9.18,14.18T8,17v3ZM4,22V20H6V17q0-1.53 0.71-2.86T8.7,12Q7.43,11.2 6.71,9.86T6,7V4H4V2H20V4H18V7q0,1.52-0.71,2.86T15.3,12q1.27,0.8 1.99,2.14T18,17v3h2v2H4Z",
  temperature:
    "M16.71,6.71Q17,6.43 17,6T16.71,5.29T16,5T15.29,5.29T15,6t0.29,0.71T16,7q0.43,0 0.71-0.29Zm-4,0Q13,6.43 13,6T12.71,5.29T12,5T11.29,5.29T11,6t0.29,0.71T12,7t0.71-0.29Zm-4,0Q9,6.43 9,6T8.71,5.29T8,5Q7.58,5 7.29,5.29T7,6T7.29,6.71T8,7T8.71,6.71ZM5,10v9H19V10H5Zm5,4h4V12H10v2ZM5,21q-0.83,0-1.41-0.59T3,19V5Q3,4.17 3.59,3.59T5,3H19q0.83,0 1.41,0.59T21,5V19q0,0.82-0.59,1.41T19,21H5Zm7-11Zm0,0Z",
  portions:
    "M1,20V17.2q0-0.85 0.44-1.56q0.44-0.71 1.16-1.09q1.55-0.78 3.15-1.16T9,13t3.25,0.39t3.15,1.16q0.72,0.38 1.16,1.09T17,17.2V20H1Zm18,0V17q0-1.1-0.61-2.11q-0.61-1.01-1.74-1.74q1.27,0.15 2.4,0.51q1.13,0.36 2.1,0.89q0.9,0.5 1.38,1.11T23,17v3H19ZM6.18,10.83Q5,9.65 5,8T6.18,5.18T9,4t2.83,1.18T13,8t-1.17,2.82T9,12T6.18,10.83Zm11.65,0Q16.65,12 15,12q-0.27,0-0.7-0.06T13.6,11.8q0.67-0.8 1.04-1.78T15,8T14.64,5.97T13.6,4.2q0.35-0.13 0.7-0.16T15,4q1.65,0 2.82,1.18T19,8t-1.18,2.82ZM3,18H15V17.2q0-0.27-0.14-0.5q-0.14-0.22-0.36-0.35q-1.35-0.68-2.72-1.01T9,15T6.23,15.34T3.5,16.35Q3.28,16.48 3.14,16.7Q3,16.93 3,17.2V18Zm7.41-8.59Q11,8.82 11,8T10.41,6.59T9,6Q8.18,6 7.59,6.59Q7,7.18 7,8T7.59,9.41T9,10q0.83,0 1.41-0.59ZM9,18ZM9,8Z",
  ingredients:
    "M7.4,11.5ZM16,22q-2.5,0-4.25-1.75T10,16t1.75-4.25T16,10t4.25,1.75T22,16t-1.75,4.25T16,22Zm0-2q1.65,0 2.82-1.18T20,16t-1.18-2.83T16,12t-2.82,1.17T12,16t1.18,2.82T16,20ZM4,20q-0.82,0-1.41-0.59T2,18V10.4Q2,10.2 2.04,10T2.15,9.6l2-4.6H4Q3.58,5 3.29,4.71T3,4V3Q3,2.57 3.29,2.29T4,2h7q0.43,0 0.71,0.29T12,3V4q0,0.42-0.29,0.71T11,5H10.85L12.5,8.8q-0.47,0.25-0.9,0.53T10.8,9.95L8.7,5H6.3L4,10.4V18H8.25q0.13,0.52 0.34,1.04T9.1,20H4ZM16,9q-1.05,0-1.77-0.73T13.5,6.5t0.73-1.78T16,4V9q0-1.05 0.73-1.78T18.5,6.5t1.78,0.72T21,9H16Zm0,7Z",
};

export function RecipeInformation({
  recipe,
  preferences,
  information,
}: {
  recipe: Recipe;
  preferences: Kitchen["preferences"];
  information: RecipeInformationValues;
}) {
  const { minutes, temperature, ingredientCount: count } = information;
  const items = [
    ...(minutes !== null
      ? [
          {
            icon: "time" as const,
            label: "Cuisson",
            value: `${displayNumber(minutes)} min`,
          },
        ]
      : []),
    ...(temperature
      ? [
          {
            icon: "temperature" as const,
            label: "Four",
            value: temperatureText(
              temperature.value,
              temperature.unit,
              preferences.temperatureDisplay,
              preferences.rounding,
            ),
          },
        ]
      : []),
    ...(positive(recipe.portions)
      ? [
          {
            icon: "portions" as const,
            label: recipe.portions > 1 ? "Portions" : "Portion",
            value: decimalText(recipe.portions),
          },
        ]
      : []),
    ...(count
      ? [
          {
            icon: "ingredients" as const,
            label: count > 1 ? "Ingrédients" : "Ingrédient",
            value: String(count),
          },
        ]
      : []),
  ];
  if (!items.length) return null;
  return (
    <span
      className="recipe-information"
      role="group"
      aria-label="Informations de la recette"
    >
      {items.map(({ icon, label, value }) => (
        <span className="recipe-information-item" key={icon}>
          <svg
            viewBox="0 0 24 24"
            width="24"
            height="24"
            fill="currentColor"
            aria-hidden="true"
            focusable="false"
          >
            <path d={iconPaths[icon]} />
          </svg>
          <span>
            <span className="recipe-information-label">{label}</span>
            <span className="recipe-information-value">{value}</span>
          </span>
        </span>
      ))}
    </span>
  );
}
