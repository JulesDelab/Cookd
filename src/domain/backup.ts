import { DATA_VERSION } from "../version";
import type { Kitchen } from "./model";
import { validateKitchen } from "./validation";

export function fullBackup(kitchen: Kitchen) {
  return {
    format: "cookd-kitchen",
    version: DATA_VERSION,
    data: validateKitchen(kitchen),
  } as const;
}
