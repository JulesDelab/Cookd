import { deleteDB, openDB, type IDBPDatabase, type IDBPTransaction } from "idb";
import { emptyKitchen, type Kitchen } from "../domain/model";
import { validateKitchen } from "../domain/validation";
import { DATABASE_NAME, DATABASE_VERSION, DATA_VERSION } from "../version";
import {
  collections,
  singletons,
  recordKey,
  KitchenIndex,
  type KitchenChanges,
  type Collection,
} from "./changes";
const storeFor = (name: Collection) =>
  name === "selection" ? "sessions" : name;
const DATA_STORES = [...collections.map(storeFor), ...singletons, "metadata"];
type Transaction = IDBPTransaction<unknown, string[], "readwrite">;
type Writer = Pick<
  IDBPTransaction<unknown, string[], "readwrite" | "versionchange">,
  "objectStore"
>;
type Reader = Pick<
  IDBPTransaction<unknown, string[], "readonly" | "readwrite">,
  "objectStore"
>;
const invalid = () =>
  new Error(
    "Les données de la cuisine sont invalides ou incomplètes. Aucune donnée n’a été remplacée.",
  );

export interface KitchenRepository {
  readRaw(): Promise<unknown>;
  load(): Promise<Kitchen>;
  reset(): Promise<Kitchen>;
  commitChanges(
    changes: KitchenChanges,
    expectedRevision: number,
  ): Promise<Kitchen>;
  replaceKitchen(next: Kitchen, expectedRevision: number): Promise<Kitchen>;
  close(): void;
}
export class StorageFormatError extends Error {
  constructor() {
    super(
      "Le format du stockage local n’est pas compatible avec cette version de Cookd. Aucune donnée n’a été modifiée. Réinitialisez la cuisine pour recommencer avec le format actuel.",
    );
  }
}
export class ConflictError extends Error {
  constructor(message?: string) {
    super(
      message ??
        "Votre cuisine a été modifiée dans une autre fenêtre. Votre dernière modification n’a pas été enregistrée. Exportez votre travail en cours, puis rechargez pour récupérer les données les plus récentes.",
    );
  }
}
async function abort(tx: Transaction) {
  try {
    tx.abort();
  } catch {
    /* Already finished or aborted. */
  }
  await tx.done.catch(() => {});
}
async function readSnapshot(tx: Reader, strict: boolean): Promise<unknown> {
  const meta = tx.objectStore("metadata");
  const result: Record<string, unknown> = {
    schemaVersion: await meta.get("schemaVersion"),
    revision: await meta.get("revision"),
  };
  if (!strict && result.schemaVersion === undefined)
    result.schemaVersion = DATA_VERSION;
  for (const name of collections) {
    const store = tx.objectStore(storeFor(name));
    const keys = await store.getAllKeys();
    const values = await store.getAll();
    const order: unknown = await meta.get(`${name}:order`);
    const byId = new Map(keys.map((key, index) => [key, values[index]]));
    const validOrder =
      Array.isArray(order) &&
      order.every((id) => typeof id === "string") &&
      new Set(order).size === order.length &&
      order.length === keys.length &&
      order.every((id) => byId.has(id));
    if (
      strict &&
      (!validOrder ||
        values.some(
          (value, index) => !value || recordKey(name, value) !== keys[index],
        ))
    )
      throw invalid();
    result[name] = validOrder ? order.map((id) => byId.get(id)) : values;
  }
  for (const name of singletons)
    result[name] = await tx.objectStore(name).get("current");
  return result;
}
async function writeSnapshot(tx: Writer, kitchen: Kitchen) {
  for (const name of DATA_STORES) await tx.objectStore(name).clear();
  for (const name of collections) {
    const store = tx.objectStore(storeFor(name));
    for (const value of kitchen[name])
      await store.put(value, recordKey(name, value));
    await tx.objectStore("metadata").put(
      kitchen[name].map((value) => recordKey(name, value)),
      `${name}:order`,
    );
  }
  for (const name of singletons)
    await tx.objectStore(name).put(kitchen[name], "current");
  await tx.objectStore("metadata").put(kitchen.schemaVersion, "schemaVersion");
  await tx.objectStore("metadata").put(kitchen.revision, "revision");
  await tx.objectStore("metadata").put(DATABASE_VERSION, "layout");
}
export class IndexedDBRepository implements KitchenRepository {
  private db: Promise<IDBPDatabase>;
  private snapshot: Kitchen | null = null;
  private index: KitchenIndex | null = null;
  constructor(private name = DATABASE_NAME) {
    this.db = this.open();
  }
  private open(): Promise<IDBPDatabase> {
    return new Promise((resolve, reject) => {
      let blocked = false;
      let failure: unknown;
      void openDB(this.name, DATABASE_VERSION, {
        upgrade(db, previousVersion, _nextVersion, tx) {
          // Opening the database reports upgrade errors; also consume the transaction's rejection.
          void tx.done.catch(() => {});
          if (previousVersion !== 0) {
            failure = new StorageFormatError();
            tx.abort();
            return;
          }
          for (const store of DATA_STORES) db.createObjectStore(store);
          // Creating the schema and its initial data succeeds or fails together.
          void writeSnapshot(tx, emptyKitchen()).catch((error) => {
            failure = error;
            try {
              tx.abort();
            } catch {
              /* Already aborted. */
            }
          });
        },
        blocked: () => {
          blocked = true;
          reject(
            new Error(
              "Fermez les autres fenêtres de Cookd, puis réessayez l’ouverture du stockage local.",
            ),
          );
        },
        blocking: () => this.close(),
      }).then(
        (db) => {
          if (blocked) {
            db.close();
            return;
          }
          if (
            !DATA_STORES.every((store) => db.objectStoreNames.contains(store))
          ) {
            db.close();
            reject(new StorageFormatError());
            return;
          }
          resolve(db);
        },
        (error) =>
          reject(
            failure ||
              (error?.name === "VersionError"
                ? new StorageFormatError()
                : error),
          ),
      );
    });
  }
  private accept(kitchen: Kitchen) {
    this.snapshot = kitchen;
    this.index = new KitchenIndex(kitchen);
    return kitchen;
  }
  async readRaw(): Promise<unknown> {
    const db = await this.db;
    const tx = db.transaction(DATA_STORES, "readonly");
    try {
      const raw = await readSnapshot(tx, false);
      await tx.done;
      return raw;
    } catch (error) {
      await tx.done.catch(() => {});
      throw error;
    }
  }
  async load() {
    const db = await this.db;
    const tx = db.transaction(DATA_STORES, "readonly");
    try {
      if ((await tx.objectStore("metadata").get("layout")) !== DATABASE_VERSION)
        throw invalid();
      const kitchen = validateKitchen(await readSnapshot(tx, true));
      await tx.done;
      return this.accept(kitchen);
    } catch (error) {
      await tx.done.catch(() => {});
      throw error;
    }
  }
  async reset() {
    let db: IDBPDatabase;
    try {
      db = await this.db;
    } catch (error) {
      if (!(error instanceof StorageFormatError)) throw error;
      // This method is called only after the user confirms erasing the kitchen.
      await new Promise<void>((resolve, reject) => {
        void deleteDB(this.name, {
          blocked: () =>
            reject(
              new Error(
                "Fermez les autres fenêtres de Cookd, puis réessayez la réinitialisation.",
              ),
            ),
        }).then(resolve, reject);
      });
      this.db = this.open();
      db = await this.db;
    }
    const tx = db.transaction(DATA_STORES, "readwrite");
    try {
      const storedRevision = await tx.objectStore("metadata").get("revision");
      const oldRevision = storedRevision;
      const revision =
        Number.isSafeInteger(oldRevision) &&
        oldRevision >= 0 &&
        oldRevision < Number.MAX_SAFE_INTEGER
          ? oldRevision
          : 0;
      const next = {
        ...emptyKitchen(),
        revision: Math.max(revision, Date.now()) + 1,
      };
      await writeSnapshot(tx, next);
      await tx.done;
      return this.accept(next);
    } catch (error) {
      await abort(tx);
      throw error;
    }
  }
  async replaceKitchen(next: Kitchen, expectedRevision: number) {
    const valid = validateKitchen(next);
    if (!this.snapshot) await this.load();
    const db = await this.db;
    const tx = db.transaction(DATA_STORES, "readwrite");
    try {
      const revision = await tx.objectStore("metadata").get("revision");
      if (revision !== expectedRevision) throw new ConflictError();
      if (!Number.isSafeInteger(revision + 1)) throw invalid();
      const saved = { ...valid, revision: revision + 1 };
      await writeSnapshot(tx, saved);
      await tx.done;
      return this.accept(saved);
    } catch (error) {
      await abort(tx);
      throw error;
    }
  }
  async commitChanges(input: KitchenChanges, expectedRevision: number) {
    if (!this.snapshot) await this.load();
    if (this.snapshot!.revision !== expectedRevision) throw new ConflictError();
    const { next, changes } = this.index!.prepare(this.snapshot!, input);
    const touched = [
      "metadata",
      ...collections.filter((name) => changes[name]).map(storeFor),
      ...singletons.filter((name) => Object.hasOwn(changes, name)),
    ];
    const db = await this.db;
    const tx = db.transaction(touched, "readwrite");
    try {
      const meta = tx.objectStore("metadata");
      const revision = await meta.get("revision");
      if (revision !== expectedRevision) throw new ConflictError();
      if (!Number.isSafeInteger(revision + 1)) throw invalid();
      for (const name of collections) {
        const change = changes[name];
        if (!change) continue;
        const store = tx.objectStore(storeFor(name));
        for (const id of change.remove || []) await store.delete(id);
        for (const value of change.put || [])
          await store.put(value, recordKey(name, value));
        const order = next[name].map((value) => recordKey(name, value));
        const old = this.snapshot![name];
        if (
          order.length !== old.length ||
          order.some((id, index) => id !== recordKey(name, old[index]))
        )
          await meta.put(order, `${name}:order`);
      }
      for (const name of singletons)
        if (Object.hasOwn(changes, name))
          await tx.objectStore(name).put(next[name], "current");
      const saved = { ...next, revision: revision + 1 };
      await meta.put(saved.revision, "revision");
      await tx.done;
      this.index!.accept(changes);
      this.snapshot = saved;
      return saved;
    } catch (error) {
      await abort(tx);
      throw error;
    }
  }
  close() {
    void this.db.then(
      (db) => db.close(),
      () => {},
    );
  }
}
