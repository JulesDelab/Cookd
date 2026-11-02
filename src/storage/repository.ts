import { deleteDB, openDB, type IDBPDatabase } from "idb";
import { emptyKitchen, type Kitchen } from "../domain/model";
import { validateKitchen } from "../domain/backup";
import { DATABASE_NAME, DATA_VERSION } from "../version";
export interface KitchenRepository {
  readRaw(): Promise<unknown>;
  load(): Promise<Kitchen>;
  reset(): Promise<Kitchen>;
  commit(next: Kitchen, expectedRevision: number): Promise<Kitchen>;
  close(): void;
}
export class ConflictError extends Error {
  constructor() {
    super(
      "Votre cuisine a été modifiée dans une autre fenêtre. Votre dernière modification n’a pas été enregistrée. Exportez votre travail en cours, puis rechargez pour récupérer les données les plus récentes.",
    );
  }
}
export class IndexedDBRepository implements KitchenRepository {
  private db: Promise<IDBPDatabase>;
  constructor(name = DATABASE_NAME) {
    this.db = new Promise((resolve, reject) => {
      let blocked = false;
      const onBlocked = () => {
        blocked = true;
        reject(
          new Error(
            "Fermez les autres fenêtres de Cookd, puis rechargez pour mettre à jour le stockage local.",
          ),
        );
      };
      // Retire obsolete Cookd databases on this origin, preserving the current
      // kitchen and any databases outside Cookd's naming namespace.
      const cleanup =
        name === DATABASE_NAME
          ? indexedDB.databases().then(async (databases) => {
              for (const { name: oldName } of databases) {
                if (blocked) return;
                if (
                  oldName &&
                  oldName !== DATABASE_NAME &&
                  (oldName === "cookd" || oldName.startsWith("cookd-"))
                )
                  await deleteDB(oldName, { blocked: onBlocked });
              }
            })
          : Promise.resolve();
      cleanup
        .then(() => {
          if (blocked) return;
          return openDB(name, DATA_VERSION, {
            upgrade(db) {
              if (!db.objectStoreNames.contains("kitchen"))
                db.createObjectStore("kitchen");
            },
            blocked: onBlocked,
            blocking: () => this.close(),
          });
        })
        .then((db) => {
          if (!db) return;
          if (blocked) db.close();
          else resolve(db);
        }, reject);
    });
  }
  async readRaw(): Promise<unknown> {
    const db = await this.db;
    return db.get("kitchen", "current");
  }
  async load() {
    const value = await this.readRaw();
    return value === undefined ? emptyKitchen() : validateKitchen(value);
  }
  async reset() {
    const db = await this.db;
    const tx = db.transaction("kitchen", "readwrite");
    try {
      const old = await tx.store.get("current");
      const revision =
        Number.isSafeInteger(old?.revision) &&
        old.revision >= 0 &&
        old.revision < Number.MAX_SAFE_INTEGER
          ? old.revision
          : 0;
      // Avoid allowing a previously open window to overwrite the fresh kitchen.
      const next = validateKitchen({
        ...emptyKitchen(),
        revision: Math.max(revision, Date.now()) + 1,
      });
      await tx.store.put(next, "current");
      await tx.done;
      return next;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* Already aborted/finished. */
      }
      await tx.done.catch(() => {});
      throw error;
    }
  }
  async commit(next: Kitchen, expectedRevision: number) {
    const valid = validateKitchen(next);
    const db = await this.db;
    const tx = db.transaction("kitchen", "readwrite");
    const old = await tx.store.get("current");
    const revision = old === undefined ? 0 : validateKitchen(old).revision;
    if (revision !== expectedRevision) {
      tx.abort();
      await tx.done.catch(() => {});
      throw new ConflictError();
    }
    const saved = { ...valid, revision: revision + 1 };
    await tx.store.put(saved, "current");
    await tx.done;
    return saved;
  }
  close() {
    void this.db.then(
      (db) => db.close(),
      () => {},
    );
  }
}
