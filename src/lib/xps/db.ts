import type { TakeRecord } from "./midi/types";
import { DEFAULT_SETTINGS } from "./roland";
import type { AppSettings, BackupRecord, NodeRecord } from "./types";

const DB_NAME = "xps-manager";
const DB_VERSION = 2;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("nodes")) db.createObjectStore("nodes", { keyPath: "id" });
      if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs");
      if (!db.objectStoreNames.contains("backups")) db.createObjectStore("backups", { keyPath: "id" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
      if (!db.objectStoreNames.contains("handles")) db.createObjectStore("handles");
      if (!db.objectStoreNames.contains("takes")) db.createObjectStore("takes", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Não foi possível abrir a biblioteca local."));
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Falha ao gravar na biblioteca."));
  });
}

async function withStore<T>(
  names: string[],
  mode: IDBTransactionMode,
  fn: (tx: IDBTransaction) => Promise<T> | T,
): Promise<T> {
  const db = await openDb();
  try {
    const tx = db.transaction(names, mode);
    const result = await fn(tx);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Falha na transação local."));
      tx.onabort = () => reject(tx.error ?? new Error("Transação local interrompida."));
    });
    return result;
  } finally {
    db.close();
  }
}

export const db = {
  async allNodes(): Promise<NodeRecord[]> {
    return withStore(["nodes"], "readonly", (tx) => requestToPromise(tx.objectStore("nodes").getAll()));
  },
  async allBackups(): Promise<BackupRecord[]> {
    return withStore(["backups"], "readonly", (tx) => requestToPromise(tx.objectStore("backups").getAll()));
  },
  async getSettings(): Promise<AppSettings> {
    const stored = await withStore(["meta"], "readonly", (tx) =>
      requestToPromise(tx.objectStore("meta").get("settings") as IDBRequest<AppSettings | undefined>),
    );
    if (!stored) return structuredClone(DEFAULT_SETTINGS);
    return {
      ...DEFAULT_SETTINGS,
      ...stored,
      destinations: { ...DEFAULT_SETTINGS.destinations, ...stored.destinations },
    };
  },
  async putSettings(settings: AppSettings): Promise<void> {
    await withStore(["meta"], "readwrite", (tx) => {
      tx.objectStore("meta").put(settings, "settings");
    });
  },
  async putNode(node: NodeRecord, blob?: Blob): Promise<void> {
    await withStore(blob ? ["nodes", "blobs"] : ["nodes"], "readwrite", (tx) => {
      tx.objectStore("nodes").put(node);
      if (blob) tx.objectStore("blobs").put(blob, node.id);
    });
  },
  async putBlob(id: string, blob: Blob): Promise<void> {
    await withStore(["blobs"], "readwrite", (tx) => {
      tx.objectStore("blobs").put(blob, id);
    });
  },
  async getBlob(id: string): Promise<Blob> {
    const blob = await withStore(["blobs"], "readonly", (tx) =>
      requestToPromise(tx.objectStore("blobs").get(id) as IDBRequest<Blob | undefined>),
    );
    if (!blob) throw new Error("O arquivo não está mais na biblioteca local.");
    return blob;
  },
  async deleteIds(ids: string[]): Promise<void> {
    if (!ids.length) return;
    await withStore(["nodes", "blobs"], "readwrite", (tx) => {
      const nodes = tx.objectStore("nodes");
      const blobs = tx.objectStore("blobs");
      for (const id of ids) {
        nodes.delete(id);
        blobs.delete(id);
      }
    });
  },
  async putBackup(backup: BackupRecord): Promise<void> {
    await withStore(["backups"], "readwrite", (tx) => {
      tx.objectStore("backups").put(backup);
    });
  },
  async deleteBackupRecord(id: string): Promise<void> {
    await withStore(["backups"], "readwrite", (tx) => {
      tx.objectStore("backups").delete(id);
    });
  },
  async saveHandle(key: string, handle: FileSystemHandle): Promise<void> {
    await withStore(["handles"], "readwrite", (tx) => {
      tx.objectStore("handles").put(handle, key);
    });
  },
  async getHandle(key: string): Promise<FileSystemDirectoryHandle | null> {
    const handle = await withStore(["handles"], "readonly", (tx) =>
      requestToPromise(tx.objectStore("handles").get(key) as IDBRequest<FileSystemDirectoryHandle | undefined>),
    );
    return handle ?? null;
  },
  async clearHandle(key: string): Promise<void> {
    await withStore(["handles"], "readwrite", (tx) => {
      tx.objectStore("handles").delete(key);
    });
  },
  async allTakes(): Promise<TakeRecord[]> {
    return withStore(["takes"], "readonly", (tx) => requestToPromise(tx.objectStore("takes").getAll()));
  },
  async putTake(take: TakeRecord): Promise<void> {
    await withStore(["takes"], "readwrite", (tx) => {
      tx.objectStore("takes").put(take);
    });
  },
  async deleteTake(id: string): Promise<void> {
    await withStore(["takes"], "readwrite", (tx) => {
      tx.objectStore("takes").delete(id);
    });
  },
};
