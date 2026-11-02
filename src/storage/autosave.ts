import type { Draft } from "../domain/model";
import { ConflictError } from "./repository";

export type AutosaveState = "saved" | "unsaved" | "saving" | "error";
export interface AutosaveClock {
  now(): number;
  set(callback: () => void, delay: number): unknown;
  clear(timer: unknown): void;
}
const clock: AutosaveClock = {
  now: () => Date.now(),
  set: (callback, delay) => setTimeout(callback, delay),
  clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

/** One latest snapshot, one in-flight write, and a deadline measured from the oldest unsaved edit. */
export class DraftAutosave {
  private pending: { draft: Draft; since: number; edited: number } | null =
    null;
  private running: Promise<void> | null = null;
  private timer: unknown;
  private conflict: unknown = null;
  private failure: unknown = null;
  private state: AutosaveState = "saved";
  constructor(
    private write: (draft: Draft) => Promise<void>,
    private changed: (state: AutosaveState, error?: unknown) => void,
    private time: AutosaveClock = clock,
  ) {}
  get unsaved() {
    return this.state !== "saved";
  }
  private report(state: AutosaveState, error?: unknown) {
    this.state = state;
    this.changed(state, error);
  }
  private clear() {
    if (this.timer !== undefined) this.time.clear(this.timer);
    this.timer = undefined;
  }
  schedule(draft: Draft) {
    const now = this.time.now();
    this.pending = { draft, since: this.pending?.since ?? now, edited: now };
    if (this.conflict) {
      this.report("error", this.conflict);
      return;
    }
    this.failure = null;
    this.report("unsaved");
    this.arm();
  }
  private arm() {
    this.clear();
    if (!this.pending || this.running || this.conflict || this.failure) return;
    const delay = Math.max(
      0,
      Math.min(this.pending.edited + 600, this.pending.since + 5000) -
        this.time.now(),
    );
    this.timer = this.time.set(() => {
      this.timer = undefined;
      void this.run().catch(() => {});
    }, delay);
  }
  private run(): Promise<void> {
    if (this.running) return this.running;
    if (!this.pending) return Promise.resolve();
    if (this.conflict) return Promise.reject(this.conflict);
    this.clear();
    const writing = this.pending;
    this.pending = null;
    this.failure = null;
    this.report("saving");
    const work = Promise.resolve()
      .then(() => this.write(writing.draft))
      .then(() => {
        this.report(this.pending ? "unsaved" : "saved");
      })
      .catch((error) => {
        // A failed old snapshot never replaces newer input.
        this.pending = this.pending
          ? { ...this.pending, since: writing.since }
          : writing;
        this.failure = error;
        if (error instanceof ConflictError) this.conflict = error;
        this.report("error", error);
        throw error;
      })
      .finally(() => {
        this.running = null;
        this.arm();
      });
    this.running = work;
    return work;
  }
  async flush() {
    this.clear();
    if (this.conflict) throw this.conflict;
    if (this.running) await this.running;
    this.clear();
    while (this.pending) await this.run();
  }
  /** Explicit save supersedes pending drafts, including a failed in-flight snapshot. */
  async cancel() {
    const wasUnsaved = this.unsaved;
    this.clear();
    this.pending = null;
    if (this.running) await this.running.catch(() => {});
    this.clear();
    this.pending = null;
    if (wasUnsaved)
      this.report(
        this.conflict ? "error" : "unsaved",
        this.conflict || undefined,
      );
  }
  failed(draft: Draft, error: unknown) {
    this.clear();
    this.pending = { draft, since: this.time.now(), edited: this.time.now() };
    this.failure = error;
    if (error instanceof ConflictError) this.conflict = error;
    this.report("error", error);
  }
  saved() {
    this.failure = null;
    this.conflict = null;
    this.report("saved");
  }
  dispose() {
    this.clear();
  }
}
