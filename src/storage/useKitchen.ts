import { useEffect, useRef, useState } from "react";
import { type Kitchen, type RecipeForm } from "../domain/model";
import { IndexedDBRepository } from "./repository";
import { errorMessage } from "../messages";
import { recoverRecipes } from "../domain/recovery";
import { DraftAutosave, type AutosaveState } from "./autosave";
import type { Update } from "./changes";
export function useKitchen() {
  const [kitchen, setKitchen] = useState<Kitchen | null>(null),
    [error, setError] = useState(""),
    [pending, setPending] = useState(0),
    [draftState, setDraftState] = useState<AutosaveState>("saved"),
    [draftError, setDraftError] = useState("");
  const current = useRef<Kitchen | null>(null),
    queue = useRef(Promise.resolve()),
    repository = useRef<IndexedDBRepository | null>(null),
    lastFailure = useRef<Error | null>(null);
  useEffect(() => {
    const repo = new IndexedDBRepository();
    repository.current = repo;
    let alive = true;
    repo
      .load()
      .then((k) => {
        if (alive) {
          current.current = k;
          setKitchen(k);
        }
      })
      .catch((e) => {
        if (alive) setError(errorMessage(e));
      });
    return () => {
      alive = false;
      repo.close();
    };
  }, []);
  useEffect(() => {
    if (!pending) return;
    const before = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, [pending]);
  const update: Update = (change) => {
    setPending((n) => n + 1);
    const work = queue.current.then(async () => {
      if (!current.current || !repository.current)
        throw new Error("Votre cuisine n’est pas encore ouverte.");
      const result = change(current.current);
      const saved =
        "replace" in result
          ? await repository.current.replaceKitchen(
              result.replace,
              current.current.revision,
            )
          : await repository.current.commitChanges(
              result,
              current.current.revision,
            );
      current.current = saved;
      lastFailure.current = null;
      setKitchen(saved);
      setError("");
    });
    queue.current = work
      .catch((e) => {
        lastFailure.current = e;
        setError(errorMessage(e));
      })
      .finally(() => setPending((n) => n - 1));
    return work;
  };
  const updateRef = useRef(update);
  updateRef.current = update;
  const [autosave] = useState(
    () =>
      new DraftAutosave(
        (draft) => updateRef.current(() => ({ draft })),
        (state, failure) => {
          setDraftState(state);
          setDraftError(failure ? errorMessage(failure) : "");
        },
      ),
  );
  useEffect(() => {
    const before = (event: BeforeUnloadEvent) => {
      if (autosave.unsaved) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const hidden = () => {
      if (document.visibilityState === "hidden" && autosave.unsaved)
        void autosave.flush().catch(() => {});
    };
    window.addEventListener("beforeunload", before);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      autosave.dispose();
      window.removeEventListener("beforeunload", before);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [autosave]);
  return {
    kitchen,
    error,
    pending,
    update,
    draftState,
    draftError,
    scheduleDraft: (form: RecipeForm) =>
      autosave.schedule({ form, updatedAt: new Date().toISOString() }),
    cancelDraft: () => autosave.cancel(),
    failDraft: (form: RecipeForm, failure: unknown) =>
      autosave.failed({ form, updatedAt: new Date().toISOString() }, failure),
    draftSaved: () => autosave.saved(),
    recover: async () => {
      if (!repository.current)
        throw new Error("Le stockage local n’est pas accessible.");
      return recoverRecipes(await repository.current.readRaw());
    },
    reset: async () => {
      if (!repository.current)
        throw new Error("Le stockage local n’est pas accessible.");
      setPending((n) => n + 1);
      try {
        await autosave.cancel();
        await queue.current;
        const saved = await repository.current.reset();
        current.current = saved;
        lastFailure.current = null;
        setError("");
        setKitchen(saved);
        autosave.saved();
      } finally {
        setPending((n) => n - 1);
      }
    },
    flush: async () => {
      await autosave.flush();
      await queue.current;
      if (lastFailure.current) throw lastFailure.current;
    },
  };
}
