import { z } from "zod";
import { groceryChecks, type GroceryChecks } from "./grocery";

const shoppingProgress = z.strictObject({
  runId: z.uuid(),
  checks: groceryChecks,
});

export function groceryBrowserStorage(accountId: string) {
  const key = `cookd:grocery:${accountId}`;
  const deductionsKey = key + ":deductions";
  const checksKey = key + ":checks";
  const memory = new Map<string, string>();

  function read(key: string) {
    try {
      return JSON.parse(
        memory.get(key) ?? localStorage.getItem(key) ?? "null",
      ) as unknown;
    } catch {
      return null;
    }
  }

  function write(key: string, value: unknown) {
    const text = JSON.stringify(value);
    try {
      localStorage.setItem(key, text);
      memory.delete(key);
    } catch {
      memory.set(key, text);
    }
  }

  function progress() {
    return shoppingProgress.safeParse(read(checksKey)).data;
  }

  function saveProgress(runId: string, checks: GroceryChecks) {
    write(checksKey, { runId, checks });
  }

  return {
    deductions(defaultValue: boolean) {
      const saved = read(deductionsKey);
      if (typeof saved === "boolean") return saved;
      write(deductionsKey, defaultValue);
      return defaultValue;
    },
    saveDeductions(value: boolean) {
      write(deductionsKey, value);
    },
    progress,
    saveProgress,
    clear() {
      memory.clear();
      try {
        localStorage.removeItem(deductionsKey);
        localStorage.removeItem(checksKey);
      } catch {
        // Browser storage can be unavailable.
      }
    },
    saveChecks(runId: string, checks: GroceryChecks) {
      // A tab still showing the previous run cannot replace newer progress.
      if (progress()?.runId === runId) saveProgress(runId, checks);
    },
  };
}
