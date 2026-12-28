import test from "node:test";
import assert from "node:assert/strict";
import {
  restoreCookingTimers,
  updateCookingTimers,
} from "../src/domain/cookingTimers";
import { recognizeCookingDurations } from "../src/domain/recipeInformation";

test("cooking durations retain their exact wording and combine hours, minutes and seconds", () => {
  const text =
    "🥣 Mélanger 45 s, cuire 20 min à 180 °C, puis laisser 1 h 30 min. Saisir 3 min par côté. Reposer 1,5 heure ou 90 minutes. Puis attendre 1h05min30s, 1,5 s et 2\u00a0min.";
  assert.deepEqual(
    recognizeCookingDurations(text).map(({ start, end, milliseconds }) => [
      text.slice(start, end),
      milliseconds,
    ]),
    [
      ["45 s", 45_000],
      ["20 min", 1_200_000],
      ["1 h 30 min", 5_400_000],
      ["3 min", 180_000],
      ["1,5 heure ou 90 minutes", 5_400_000],
      ["1h05min30s", 3_930_000],
      ["1,5 s", 1500],
      ["2\u00a0min", 120_000],
    ],
  );
});

test("each duration range keeps its full wording and takes the shortest endpoint", () => {
  for (const [text, milliseconds] of [
    ["15 a 20 minutes", 900_000],
    ["10 à 15 min", 600_000],
    ["15–10 min", 600_000],
    ["10 min à 15 min", 600_000],
    ["10 min-15 min", 600_000],
    ["entre 2 h et 1 h 10 min", 4_200_000],
    ["entre 1 et 2 h 30 min", 3_600_000],
    ["12 à 10 à 15 min", 600_000],
    ["2 min ou 45 s", 45_000],
    ["1,5 s à 2 s", 1500],
  ] as const) {
    assert.deepEqual(recognizeCookingDurations(text), [
      { start: 0, end: text.length, milliseconds },
    ]);
  }
  const text = "Cuire 10 à 15 min à 180 °C, puis laisser 5 min.";
  assert.deepEqual(
    recognizeCookingDurations(text).map(({ start, end }) =>
      text.slice(start, end),
    ),
    ["10 à 15 min", "5 min"],
  );
});

test("temperatures, fractions and invalid durations remain text", () => {
  for (const text of [
    "180–200 °C, 350 °F",
    "x20 min, 0 min, -5 min, 1/2 min, 5 mg",
    "0 à 5 min",
  ])
    assert.deepEqual(recognizeCookingDurations(text), [], text);
});

const first = { id: "first", recipeTitle: "Tarte", stepNumber: 1 };
const second = { id: "second", recipeTitle: "Tarte", stepNumber: 1 };
const paused = { id: "paused", recipeTitle: "Muffins", stepNumber: 3 };

test("replaying the same timer ID keeps the original timer and deadline", () => {
  const action = { type: "start", timer: first, milliseconds: 3000 } as const;
  const started = updateCookingTimers([], 1000, action);
  const duplicate = updateCookingTimers(started.timers, 1100, action);
  assert.equal(duplicate.timers, started.timers);
  assert.equal(duplicate.changed, undefined);
  const elapsed = updateCookingTimers(duplicate.timers, 4000, action);
  assert.deepEqual(elapsed.timers, [
    { ...first, status: "finished", finishedAt: 4000 },
  ]);
});

test("a running or paused duration blocks a new ID for the same source", () => {
  const sourceId = "recipe:step:3000:1";
  const action = {
    type: "start",
    timer: { ...first, sourceId },
    milliseconds: 3000,
  } as const;
  const started = updateCookingTimers([], 1000, action);
  const retry = { ...action, timer: { ...second, sourceId } };
  const restored = restoreCookingTimers(JSON.stringify(started.timers), 1100);
  const runningDuplicate = updateCookingTimers(restored.timers, 1100, retry);
  assert.equal(runningDuplicate.timers, restored.timers);
  assert.equal(runningDuplicate.existing?.id, first.id);

  const held = updateCookingTimers(restored.timers, 1200, {
    type: "pause",
    id: first.id,
  });
  const pausedDuplicate = updateCookingTimers(held.timers, 5000, retry);
  assert.equal(pausedDuplicate.existing?.id, first.id);
  const resumed = updateCookingTimers(held.timers, 5100, {
    type: "resume",
    id: first.id,
  });
  assert.equal(
    updateCookingTimers(resumed.timers, 5200, retry).existing?.id,
    first.id,
  );

  const stopped = updateCookingTimers(resumed.timers, 5300, {
    type: "remove",
    id: first.id,
  });
  assert.equal(
    updateCookingTimers(stopped.timers, 5400, retry).changed?.id,
    second.id,
  );
  const finished = updateCookingTimers(resumed.timers, 8000, retry);
  assert.deepEqual(
    finished.timers.map((timer) => [timer.id, timer.sourceId, timer.status]),
    [
      [first.id, sourceId, "finished"],
      [second.id, sourceId, "running"],
    ],
  );
});

test("distinct occurrences with the same duration finish independently in one update", () => {
  const started = updateCookingTimers([], 1000, {
    type: "start",
    timer: { ...first, sourceId: "recipe:step:3000:1" },
    milliseconds: 3000,
  });
  const both = updateCookingTimers(started.timers, 1100, {
    type: "start",
    timer: { ...second, sourceId: "recipe:step:3000:2" },
    milliseconds: 3000,
  });
  assert.equal(updateCookingTimers(both.timers, 3999).timers, both.timers);
  const completed = updateCookingTimers(both.timers, 4100);
  assert.deepEqual(
    completed.finished.map((timer) => timer.id),
    [first.id, second.id],
  );
  assert.deepEqual(
    completed.timers.map((timer) => timer.status),
    ["finished", "finished"],
  );
  assert.deepEqual(updateCookingTimers(completed.timers, 5000).finished, []);
  const dismissed = updateCookingTimers(completed.timers, 5000, {
    type: "remove",
    id: first.id,
  });
  assert.deepEqual(dismissed.timers, [
    {
      ...second,
      sourceId: "recipe:step:3000:2",
      status: "finished",
      finishedAt: 4100,
    },
  ]);
});

test("pausing a timer freezes its remaining time while another timer continues", () => {
  const started = updateCookingTimers([], 1000, {
    type: "start",
    timer: first,
    milliseconds: 5000,
  });
  const both = updateCookingTimers(started.timers, 1000, {
    type: "start",
    timer: second,
    milliseconds: 5000,
  });
  const held = updateCookingTimers(both.timers, 3000, {
    type: "pause",
    id: first.id,
  });
  assert.deepEqual(held.timers, [
    { ...first, status: "paused", remainingMs: 3000 },
    { ...second, status: "running", finishAt: 6000 },
  ]);
  const elapsed = updateCookingTimers(held.timers, 8000);
  assert.deepEqual(elapsed.finished, [
    { ...second, status: "finished", finishedAt: 6000 },
  ]);
  const resumed = updateCookingTimers(elapsed.timers, 10_000, {
    type: "resume",
    id: first.id,
  });
  assert.deepEqual(resumed.timers[0], {
    ...first,
    status: "running",
    finishAt: 13_000,
  });
  assert.deepEqual(updateCookingTimers(resumed.timers, 13_000).finished, [
    { ...first, status: "finished", finishedAt: 13_000 },
  ]);
});

test("restoration keeps running deadlines and paused durations and finishes overdue timers", () => {
  const stored = JSON.stringify([
    { ...first, status: "running", finishAt: 20_000 },
    { ...second, status: "running", finishAt: 5000 },
    { ...paused, status: "paused", remainingMs: 5000 },
    { id: "invalid", status: "paused", remainingMs: -5 },
  ]);
  const restored = restoreCookingTimers(stored, 5000);
  assert.deepEqual(restored.timers, [
    { ...first, status: "running", finishAt: 20_000 },
    { ...second, status: "finished", finishedAt: 5000 },
    { ...paused, status: "paused", remainingMs: 5000 },
  ]);
  assert.deepEqual(restored.finished, [
    { ...second, status: "finished", finishedAt: 5000 },
  ]);
  assert.deepEqual(
    restoreCookingTimers(JSON.stringify(restored.timers), 10_000).finished,
    [],
  );
  assert.deepEqual(restoreCookingTimers("invalid JSON", 10_000).timers, []);
});
