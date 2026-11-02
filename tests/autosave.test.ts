import test from "node:test";
import assert from "node:assert/strict";
import {
  DraftAutosave,
  type AutosaveClock,
  type AutosaveState,
} from "../src/storage/autosave";
import { ConflictError } from "../src/storage/repository";
import { newForm, type Draft } from "../src/domain/model";

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
class Clock implements AutosaveClock {
  value = 0;
  next = 0;
  timers = new Map<number, { callback: () => void; at: number }>();
  now = () => this.value;
  set = (callback: () => void, delay: number) => {
    const id = ++this.next;
    this.timers.set(id, { callback, at: this.value + delay });
    return id;
  };
  clear = (id: unknown) => {
    this.timers.delete(id as number);
  };
  async tick(ms: number) {
    const end = this.value + ms;
    while (true) {
      const due = [...this.timers]
        .filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.value = due[1].at;
      this.timers.delete(due[0]);
      due[1].callback();
      await settle();
    }
    this.value = end;
    await settle();
  }
}
function draft(title: string): Draft {
  return { form: { ...newForm(), title }, updatedAt: new Date().toISOString() };
}
function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
test("typing updates immediately but persists only the latest draft 600 ms after the last edit", async () => {
  const time = new Clock(),
    writes: Draft[] = [],
    states: AutosaveState[] = [];
  const saver = new DraftAutosave(
    async (value) => {
      writes.push(value);
    },
    (state) => states.push(state),
    time,
  );
  saver.schedule(draft("a"));
  await time.tick(500);
  saver.schedule(draft("ab"));
  await time.tick(599);
  assert.equal(writes.length, 0);
  assert.equal(saver.unsaved, true);
  await time.tick(1);
  assert.deepEqual(
    writes.map((value) => value.form.title),
    ["ab"],
  );
  assert.equal(saver.unsaved, false);
  assert.deepEqual(states, ["unsaved", "unsaved", "saving", "saved"]);
});
test("continuous typing saves at five seconds from the oldest unsaved edit", async () => {
  const time = new Clock(),
    writes: { at: number; title: string }[] = [];
  const saver = new DraftAutosave(
    async (value) => {
      writes.push({ at: time.now(), title: value.form.title });
    },
    () => {},
    time,
  );
  for (let i = 0; i < 25; i++) {
    saver.schedule(draft(String(i)));
    await time.tick(400);
  }
  assert.deepEqual(writes, [{ at: 5000, title: "12" }]);
  await time.tick(200);
  assert.deepEqual(writes[1], { at: 10200, title: "24" });
});
test("flush saves immediately and returns only after persistence completes", async () => {
  const time = new Clock(),
    wait = deferred(),
    writes: Draft[] = [];
  const saver = new DraftAutosave(
    async (value) => {
      writes.push(value);
      await wait.promise;
    },
    () => {},
    time,
  );
  saver.schedule(draft("latest"));
  let finished = false;
  const flush = saver.flush().then(() => {
    finished = true;
  });
  await settle();
  assert.equal(writes.length, 1);
  assert.equal(finished, false);
  assert.equal(saver.unsaved, true);
  wait.resolve();
  await flush;
  assert.equal(saver.unsaved, false);
  assert.equal(time.timers.size, 0);
});
test("edits during a slow save coalesce, never overlap, and remain unsaved until the latest commit", async () => {
  const time = new Clock(),
    wait = deferred(),
    writes: string[] = [],
    states: AutosaveState[] = [];
  const saver = new DraftAutosave(
    async (value) => {
      writes.push(value.form.title);
      if (writes.length === 1) await wait.promise;
    },
    (state) => states.push(state),
    time,
  );
  saver.schedule(draft("first"));
  await time.tick(600);
  saver.schedule(draft("second"));
  await time.tick(500);
  saver.schedule(draft("third"));
  await time.tick(6000);
  assert.deepEqual(writes, ["first"]);
  wait.resolve();
  await settle();
  assert.equal(states.at(-1), "unsaved");
  await time.tick(0);
  assert.deepEqual(writes, ["first", "third"]);
  assert.equal(saver.unsaved, false);
});
test("explicit save cancels pending timers, waits for in-flight work, and cannot recreate the draft", async () => {
  const time = new Clock(),
    wait = deferred(),
    writes: string[] = [];
  const saver = new DraftAutosave(
    async (value) => {
      writes.push(value.form.title);
      await wait.promise;
    },
    () => {},
    time,
  );
  saver.schedule(draft("first"));
  await time.tick(600);
  saver.schedule(draft("final recipe"));
  let cancelled = false;
  const cancel = saver.cancel().then(() => {
    cancelled = true;
  });
  await settle();
  assert.equal(cancelled, false);
  wait.resolve();
  await cancel;
  assert.equal(saver.unsaved, true);
  saver.saved();
  await time.tick(10000);
  await saver.flush();
  assert.deepEqual(writes, ["first"]);
  assert.equal(saver.unsaved, false);
});
test("a failed older write retains newer input and retries only on an explicit flush or later edit", async () => {
  const time = new Clock(),
    wait = deferred(),
    writes: string[] = [];
  const saver = new DraftAutosave(
    async (value) => {
      writes.push(value.form.title);
      if (writes.length === 1) await wait.promise;
    },
    () => {},
    time,
  );
  saver.schedule(draft("old"));
  await time.tick(600);
  saver.schedule(draft("new"));
  wait.reject(new Error("disk full"));
  await settle();
  await time.tick(20000);
  assert.deepEqual(writes, ["old"]);
  assert.equal(saver.unsaved, true);
  await saver.flush();
  assert.deepEqual(writes, ["old", "new"]);
  assert.equal(saver.unsaved, false);
});
test("conflicts do not retry on timers, further typing, visibility flush, or navigation flush", async () => {
  const time = new Clock();
  let calls = 0;
  const saver = new DraftAutosave(
    async () => {
      calls++;
      throw new ConflictError();
    },
    () => {},
    time,
  );
  saver.schedule(draft("first"));
  await time.tick(600);
  saver.schedule(draft("latest"));
  await time.tick(10000);
  await assert.rejects(() => saver.flush(), ConflictError);
  assert.equal(calls, 1);
  assert.equal(saver.unsaved, true);
});
test("explicit save failure retains the current form for retry without restarting the timer", async () => {
  const time = new Clock(),
    writes: string[] = [];
  const saver = new DraftAutosave(
    async (value) => {
      writes.push(value.form.title);
    },
    () => {},
    time,
  );
  saver.schedule(draft("latest"));
  await saver.cancel();
  saver.failed(draft("latest"), new Error("storage failure"));
  await time.tick(10000);
  assert.deepEqual(writes, []);
  assert.equal(saver.unsaved, true);
  await saver.flush();
  assert.deepEqual(writes, ["latest"]);
});
