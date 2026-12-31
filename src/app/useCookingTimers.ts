import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { id } from "../domain/model";
import {
  parseCookingTimers,
  timerLabel,
  updateCookingTimers,
  type CookingTimer,
  type CookingTimerAction,
  type CookingTimerStart,
} from "../domain/cookingTimers";

function readTimers(key: string) {
  try {
    return parseCookingTimers(localStorage.getItem(key));
  } catch {
    return undefined;
  }
}

function saveTimers(key: string, timers: CookingTimer[]) {
  try {
    if (timers.length) localStorage.setItem(key, JSON.stringify(timers));
    else localStorage.removeItem(key);
    return true;
  } catch {
    // Timers still work in this session if browser storage is unavailable.
    return false;
  }
}

function completionMessage(finished: CookingTimer[]) {
  if (!finished.length) return "";
  const status =
    finished.length === 1 ? "Minuterie terminée" : "Minuteries terminées";
  return `${status} : ${finished.map(timerLabel).join(", ")}.`;
}

function timerAnnouncements(previous: CookingTimer[], timers: CookingTimer[]) {
  const before = new Map(previous.map((timer) => [timer.id, timer.status]));
  const finished: CookingTimer[] = [];
  const messages: string[] = [];
  for (const timer of timers) {
    const status = before.get(timer.id);
    if (status === timer.status) continue;
    if (timer.status === "finished") {
      finished.push(timer);
      continue;
    }
    const change =
      timer.status === "paused"
        ? "Minuterie en pause"
        : status === "paused"
          ? "Minuterie reprise"
          : "Minuterie démarrée";
    messages.push(`${change} : ${timerLabel(timer)}.`);
  }
  const remaining = new Set(timers.map((timer) => timer.id));
  for (const timer of previous) {
    if (remaining.has(timer.id)) continue;
    const change =
      timer.status === "finished" ? "Minuterie retirée" : "Minuterie arrêtée";
    messages.push(`${change} : ${timerLabel(timer)}.`);
  }
  return {
    announcement: [completionMessage(finished), ...messages]
      .filter(Boolean)
      .join(" "),
    announceCompletion: finished.length > 0,
  };
}

function playChime(context: AudioContext | undefined) {
  if (context?.state !== "running") return;
  const start = context.currentTime;
  const tone = context.createOscillator();
  const volume = context.createGain();
  tone.frequency.setValueAtTime(830, start);
  tone.frequency.exponentialRampToValueAtTime(510, start + 0.18);
  volume.gain.setValueAtTime(0.0001, start);
  volume.gain.exponentialRampToValueAtTime(0.18, start + 0.015);
  volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
  tone.connect(volume).connect(context.destination);
  tone.start(start);
  tone.stop(start + 0.22);
}

export function useCookingTimers(accountId: string) {
  const key = `cookd:timers:${accountId}`;
  const [state, setState] = useState(() => {
    const { timers, finished } = updateCookingTimers(
      readTimers(key) ?? [],
      Date.now(),
    );
    return {
      timers,
      announcement: completionMessage(finished),
      announcementId: 0,
      announceCompletion: finished.length > 0,
    };
  });
  const current = useRef(state);
  const audio = useRef<AudioContext>(undefined);
  const mounted = useRef(false);
  const storageAvailable = useRef(true);

  const enableAudio = useCallback(() => {
    try {
      audio.current ??= new AudioContext();
      if (audio.current.state !== "running")
        void audio.current.resume().catch(() => {});
    } catch {
      // The tray and live announcement are available without audio.
    }
  }, []);

  const publish = useCallback((timers: CookingTimer[]) => {
    const previous = current.current;
    if (JSON.stringify(previous.timers) === JSON.stringify(timers)) return;
    const next = {
      timers,
      ...timerAnnouncements(previous.timers, timers),
      announcementId: previous.announcementId + 1,
    };
    current.current = next;
    setState(next);
  }, []);

  const update = useCallback(
    async (action?: CookingTimerAction, audible = true) => {
      if (action?.type === "resume") enableAudio();
      function commit() {
        if (
          !mounted.current ||
          (!action && audible && document.visibilityState !== "visible")
        )
          return;
        const stored = storageAvailable.current ? readTimers(key) : undefined;
        storageAvailable.current = stored !== undefined;
        const previous = stored ?? current.current.timers;
        const { timers, finished, existing } = updateCookingTimers(
          previous,
          Date.now(),
          action,
        );
        if (timers !== previous && storageAvailable.current)
          storageAvailable.current = saveTimers(key, timers);
        publish(timers);
        if (
          audible &&
          finished.length &&
          document.visibilityState === "visible"
        )
          playChime(audio.current);
        return existing;
      }
      // Serialize the read, duplicate check and write across tabs for this account.
      return navigator.locks
        ? navigator.locks.request(key, commit).catch(() => undefined)
        : commit();
    },
    [key, enableAudio, publish],
  );

  useEffect(() => {
    mounted.current = true;
    function syncStorage(event: StorageEvent) {
      if (
        !storageAvailable.current ||
        (event.key !== key && event.key !== null)
      )
        return;
      const timers = readTimers(key);
      if (timers) publish(timers);
    }
    function syncVisibility() {
      if (document.visibilityState === "visible") void update(undefined, false);
    }
    window.addEventListener("storage", syncStorage);
    window.addEventListener("pageshow", syncVisibility);
    document.addEventListener("visibilitychange", syncVisibility);
    void update(undefined, false);
    return () => {
      mounted.current = false;
      window.removeEventListener("storage", syncStorage);
      window.removeEventListener("pageshow", syncVisibility);
      document.removeEventListener("visibilitychange", syncVisibility);
      void audio.current?.close().catch(() => {});
      audio.current = undefined;
    };
  }, [key, publish, update]);

  const nextFinish = state.timers.reduce(
    (earliest, timer) =>
      timer.status === "running"
        ? Math.min(earliest, timer.finishAt)
        : earliest,
    Infinity,
  );
  useEffect(() => {
    if (!Number.isFinite(nextFinish)) return;
    // Give nearby deadlines a brief window to share one announcement.
    const wakeAt = nextFinish + 250;
    let timeout: number;
    function schedule() {
      timeout = window.setTimeout(
        () => {
          if (Date.now() < wakeAt) schedule();
          else if (document.visibilityState === "visible") void update();
        },
        Math.min(Math.max(0, wakeAt - Date.now()), 2 ** 31 - 1),
      );
    }
    schedule();
    document.addEventListener("click", enableAudio);
    document.addEventListener("keydown", enableAudio);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("click", enableAudio);
      document.removeEventListener("keydown", enableAudio);
    };
  }, [nextFinish, update, enableAudio]);

  function start({ milliseconds, ...label }: CookingTimerStart) {
    enableAudio();
    return update({
      type: "start",
      timer: { id: id(), ...label },
      milliseconds,
    });
  }

  const activeSources = useMemo(
    () =>
      new Set(
        state.timers.flatMap((timer) =>
          timer.sourceId && timer.status !== "finished" ? [timer.sourceId] : [],
        ),
      ),
    [state.timers],
  );

  return {
    ...state,
    activeSources,
    start,
    update,
    clear: () => saveTimers(key, []),
  };
}
