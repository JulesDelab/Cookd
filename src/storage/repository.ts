import { openDB, type IDBPDatabase } from "idb";
import { emptyKitchen, type Kitchen } from "../domain/model";
import { validateKitchen } from "../domain/backup";
export interface KitchenRepository {
  load(): Promise<Kitchen>;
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
  constructor(name = "cookd-kitchen-v3") {
    this.db = new Promise((resolve, reject) => {
      let blocked = false;
      openDB(name, 1, {
        upgrade(db) {
          if (!db.objectStoreNames.contains("kitchen"))
            db.createObjectStore("kitchen");
        },
        blocked() {
          blocked = true;
          reject(
            new Error(
              "Fermez les autres fenêtres de Cookd, puis rechargez pour mettre à jour le stockage local.",
            ),
          );
        },
        blocking: () => {
          void this.db.then((db) => db.close());
        },
      }).then((db) => {
        if (blocked) db.close();
        else resolve(db);
      }, reject);
    });
  }
  async load() {
    const db = await this.db;
    const value = await db.get("kitchen", "current");
    return value === undefined ? emptyKitchen() : validateKitchen(value);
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
    void this.db.then((db) => db.close());
  }
}
