import { useEffect, useLayoutEffect, useState } from "react";
import {
  timerLabel,
  type CookingTimer,
  type CookingTimerAction,
} from "../domain/cookingTimers";
import { Modal } from "./common";

function countdown(milliseconds: number) {
  const seconds = Math.max(1, Math.ceil(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = String(seconds % 60).padStart(2, "0");
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${remainder}`
    : `${minutes}:${remainder}`;
}

function TimerPreviewLabel({ timer }: { timer: CookingTimer }) {
  return (
    <span className="cooking-timer-preview-label">
      <span>{timer.recipeTitle}</span>
      <span> · Étape {timer.stepNumber}</span>
    </span>
  );
}

export function CookingTimerTray({
  open,
  setOpen,
  timers,
  announcement,
  announcementId,
  update,
  saveBarHeight,
  onEmptyClose,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  timers: CookingTimer[];
  announcement: string;
  announcementId: number;
  update: (action: CookingTimerAction) => void;
  saveBarHeight: number;
  onEmptyClose: () => void;
}) {
  const [, refreshCountdown] = useState(0);
  const now = Date.now();
  const running = timers
    .filter((timer) => timer.status === "running")
    .sort((a, b) => a.finishAt - b.finishAt);
  const paused = timers.filter((timer) => timer.status === "paused");
  const finished = timers
    .filter((timer) => timer.status === "finished")
    .sort((a, b) => b.finishedAt - a.finishedAt);
  const next = running.at(0) ?? paused.at(0);
  const lastFinished = finished.at(0);
  const active = running.length + paused.length;
  const ticking = running.length > 0;
  const hasTimers = timers.length > 0;

  useLayoutEffect(() => {
    if (!hasTimers || !saveBarHeight) return;
    const root = document.documentElement;
    root.style.setProperty(
      "--cooking-timer-tray-offset",
      `${saveBarHeight + 8}px`,
    );
    return () => {
      root.style.removeProperty("--cooking-timer-tray-offset");
    };
  }, [hasTimers, saveBarHeight]);

  useEffect(() => {
    if (!ticking) return;
    const interval = window.setInterval(
      () => refreshCountdown((tick) => tick + 1),
      250,
    );
    return () => window.clearInterval(interval);
  }, [ticking]);

  function timeLeft(timer: (typeof running)[number] | (typeof paused)[number]) {
    return countdown(
      timer.status === "running" ? timer.finishAt - now : timer.remainingMs,
    );
  }

  function close() {
    setOpen(false);
    if (!timers.length) requestAnimationFrame(onEmptyClose);
  }

  const liveMessage = <span key={announcementId}>{announcement}</span>;
  return (
    <>
      <div className="sr-only" role="status" aria-atomic="true">
        {liveMessage}
      </div>
      {hasTimers && (
        <>
          <div className="cooking-timer-space" aria-hidden="true" />
          <button
            type="button"
            className="cooking-timer-tray"
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen(true)}
          >
            <strong>
              Minuteries · {active} {active === 1 ? "active" : "actives"}
            </strong>
            {next && (
              <span className="cooking-timer-preview">
                <span className="cooking-timer-time">
                  {next.status === "paused" ? "En pause · " : ""}
                  {timeLeft(next)}
                </span>
                <TimerPreviewLabel timer={next} />
              </span>
            )}
            {lastFinished && (
              <span className="cooking-timer-preview cooking-timer-finished">
                <strong>
                  {finished.length === 1
                    ? "Terminée"
                    : `${finished.length} terminées`}
                </strong>
                <TimerPreviewLabel timer={lastFinished} />
              </span>
            )}
          </button>
        </>
      )}
      {open && (
        <Modal
          title="Minuteries"
          onClose={close}
          className="cookbook-dialog cooking-timer-dialog"
          dismissBackdrop
          showVisualAnnouncements={false}
        >
          {timers.length ? (
            <ul className="cooking-timer-list">
              {[...finished, ...running, ...paused].map((timer) => {
                const label = timerLabel(timer);
                const done = timer.status === "finished";
                return (
                  <li
                    key={timer.id}
                    className={done ? "cooking-timer-finished" : undefined}
                  >
                    <strong>{label}</strong>
                    <span className="cooking-timer-time">
                      {done ? "Terminée" : timeLeft(timer)}
                      {timer.status === "paused" && " · En pause"}
                    </span>
                    <div className="cooking-timer-actions">
                      {!done && (
                        <button
                          type="button"
                          className="ghost-button"
                          aria-label={`${timer.status === "paused" ? "Reprendre" : "Mettre en pause"} la minuterie : ${label}`}
                          onClick={() =>
                            update({
                              type:
                                timer.status === "paused" ? "resume" : "pause",
                              id: timer.id,
                            })
                          }
                        >
                          {timer.status === "paused" ? "Reprendre" : "Pause"}
                        </button>
                      )}
                      <button
                        type="button"
                        className="ghost-button"
                        aria-label={`${done ? "Retirer" : "Arrêter"} la minuterie : ${label}`}
                        onClick={(event) => {
                          event.currentTarget
                            .closest("dialog")
                            ?.querySelector<HTMLButtonElement>(
                              ".dialog-head button",
                            )
                            ?.focus();
                          update({ type: "remove", id: timer.id });
                        }}
                      >
                        {done ? "Retirer" : "Arrêter"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>Aucune minuterie.</p>
          )}
        </Modal>
      )}
    </>
  );
}
