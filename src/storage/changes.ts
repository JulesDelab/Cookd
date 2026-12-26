import type { Ingredient, Kitchen, PantryItem } from "../domain/model";

type KitchenChanges = {
  ingredients?: { put: Ingredient[] };
  pantry?: { put?: PantryItem[]; remove?: string[] };
  preferences?: Kitchen["preferences"];
};

export type Update = (
  change: (current: Readonly<Kitchen>) => KitchenChanges,
) => Promise<void>;
