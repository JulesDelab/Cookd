import { z } from "zod";

const timerFields = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1).optional(),
  recipeTitle: z.string().min(1),
  stepNumber: z.number().int().positive(),
});
const timerSchema = z.discriminatedUnion("status", [
  timerFields.extend({
    status: z.literal("running"),
    finishAt: z.number().positive(),
  }),
  timerFields.extend({
    status: z.literal("paused"),
    remainingMs: z.number().positive(),
  }),
  timerFields.extend({
    status: z.literal("finished"),
    finishedAt: z.number().positive(),
  }),
]);

export type CookingTimer = z.infer<typeof timerSchema>;
type TimerLabel = z.infer<typeof timerFields>;
type FinishedTimer = Extract<CookingTimer, { status: "finished" }>;

export type CookingTimerStart = {
  sourceId: string;
  recipeTitle: string;
  stepNumber: number;
  milliseconds: number;
};

export type CookingTimerAction =
  | { type: "start"; timer: TimerLabel; milliseconds: number }
  | { type: "pause" | "resume" | "remove"; id: string };

export function timerLabel(timer: TimerLabel) {
  return `${timer.recipeTitle} · Étape ${timer.stepNumber}`;
}

export function updateCookingTimers(
  previous: CookingTimer[],
  now: number,
  action?: CookingTimerAction,
) {
  const finished: FinishedTimer[] = [];
  let changed: CookingTimer | undefined;
  const timers = previous.flatMap((timer): CookingTimer[] => {
    let current = timer;
    if (timer.status === "running" && timer.finishAt <= now) {
      const { finishAt, ...label } = timer;
      current = {
        ...label,
        status: "finished",
        finishedAt: finishAt,
      };
      finished.push(current);
    }
    if (action?.type === "start" || action?.id !== current.id) return [current];
    if (action.type === "remove") {
      changed = current;
      return [];
    }
    if (action.type === "pause" && current.status === "running") {
      const { finishAt, ...label } = current;
      changed = {
        ...label,
        status: "paused",
        remainingMs: finishAt - now,
      };
      return [changed];
    }
    if (action.type === "resume" && current.status === "paused") {
      const { remainingMs, ...label } = current;
      changed = {
        ...label,
        status: "running",
        finishAt: now + remainingMs,
      };
      return [changed];
    }
    return [current];
  });
  let existing: CookingTimer | undefined;
  if (action?.type === "start") {
    const { id, sourceId } = action.timer;
    existing = timers.find(
      (timer) =>
        timer.id === id ||
        (sourceId !== undefined &&
          timer.sourceId === sourceId &&
          timer.status !== "finished"),
    );
    if (!existing) {
      changed = {
        ...action.timer,
        status: "running",
        finishAt: now + action.milliseconds,
      };
      timers.push(changed);
    }
  }
  return {
    timers: finished.length || changed ? timers : previous,
    finished,
    changed,
    existing,
  };
}

export function parseCookingTimers(stored: string | null) {
  const timers: CookingTimer[] = [];
  const ids = new Set<string>();
  let data: unknown;
  try {
    data = stored === null ? [] : JSON.parse(stored);
  } catch {
    return timers;
  }
  if (Array.isArray(data)) {
    for (const item of data) {
      const parsed = timerSchema.safeParse(item);
      if (!parsed.success || ids.has(parsed.data.id)) continue;
      ids.add(parsed.data.id);
      timers.push(parsed.data);
    }
  }
  return timers;
}

export function restoreCookingTimers(stored: string | null, now: number) {
  return updateCookingTimers(parseCookingTimers(stored), now);
}
