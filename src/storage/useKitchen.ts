import { useEffect, useRef, useState } from "react";
import { type Kitchen } from "../domain/model";
import { IndexedDBRepository } from "./repository";
import { errorMessage } from "../messages";
import { recoverRecipes } from "../domain/recovery";
export function useKitchen() {
  const [kitchen, setKitchen] = useState<Kitchen | null>(null),
    [error, setError] = useState(""),
    [initializationNotice, setInitializationNotice] = useState<string | null>(
      null,
    ),
    [pending, setPending] = useState(0);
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
          setInitializationNotice(repo.initializationNotice);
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
  const update = (change: (k: Kitchen) => Kitchen | void): Promise<void> => {
    setPending((n) => n + 1);
    const work = queue.current.then(async () => {
      if (!current.current || !repository.current)
        throw new Error("Votre cuisine n’est pas encore ouverte.");
      const next = structuredClone(current.current);
      const result = change(next) || next;
      const saved = await repository.current.commit(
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
  return {
    kitchen,
    initializationNotice,
    dismissInitializationNotice: async () => {
      if (!repository.current) return;
      try {
        await repository.current.dismissInitializationNotice();
        setInitializationNotice(null);
      } catch (error) {
        setError(errorMessage(error));
      }
    },
    error,
    pending,
    update,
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
        await queue.current;
        const saved = await repository.current.reset();
        current.current = saved;
        setInitializationNotice(null);
        lastFailure.current = null;
        setError("");
        setKitchen(saved);
      } finally {
        setPending((n) => n - 1);
      }
    },
    flush: async () => {
      await queue.current;
      if (lastFailure.current) throw lastFailure.current;
    },
  };
}
