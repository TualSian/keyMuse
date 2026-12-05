"use client";

// Raw recordings are kept in IndexedDB as binary Float32Arrays (never as localStorage strings) so
// replay and the vocal harmoniser survive a reload. They stay on this device and are never uploaded.
// Every call degrades gracefully (private mode, quota, unsupported browser) — it just returns nothing.

export interface StoredRecording {
  samples: Float32Array;
  sampleRate: number;
}

const DB_NAME = "keymuse";
const STORE = "recordings";
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("IndexedDB unavailable"));
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error("IndexedDB blocked"));
    });
    dbPromise.catch(() => (dbPromise = null));
  }
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const req = fn(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function saveRecording(id: string, rec: StoredRecording): Promise<boolean> {
  try {
    await run("readwrite", (s) => s.put({ samples: rec.samples, sampleRate: rec.sampleRate }, id));
    return true;
  } catch {
    return false;
  }
}

export async function loadRecording(id: string): Promise<StoredRecording | undefined> {
  try {
    const r = (await run("readonly", (s) => s.get(id))) as StoredRecording | undefined;
    return r && r.samples instanceof Float32Array && Number.isFinite(r.sampleRate) && r.sampleRate > 0 ? r : undefined;
  } catch {
    return undefined;
  }
}

export async function deleteRecording(id: string): Promise<void> {
  try {
    await run("readwrite", (s) => s.delete(id));
  } catch {
    /* ignore */
  }
}

export async function clearRecordings(): Promise<void> {
  try {
    await run("readwrite", (s) => s.clear());
  } catch {
    /* ignore */
  }
}
