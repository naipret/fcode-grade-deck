import type {
  GradeRecord,
  MediaUploadEntry,
  RoomConfig,
  RoomSummary,
  SubmissionItem,
} from "../model/DomainTypes";
import { readMediaUploadBytes } from "../util/MediaHelper";

const DB_NAME = "grade-deck-db";
const DB_VERSION = 1;
const ROOMS_STORE = "rooms";
const MEDIA_STORE = "media";

/**
 * Persisted host room record stored in IndexedDB across browser reloads.
 */
export interface StoredHostRoom {
  roomId: string;
  config: RoomConfig;
  passwordHash?: string;
  hostPasswordHash?: string;
  items: SubmissionItem[];
  grades: GradeRecord[];
  updatedAt: number;
}

interface StoredMediaRecord {
  key: string;
  roomId: string;
  itemId: string;
  fileName: string;
  mimeType: string;
  bytes: ArrayBuffer;
}

/**
 * Persists host room configurations, items, grades, and media blobs in IndexedDB with an in-memory fallback.
 */
export class IndexedDBStore {
  private readonly memoryRooms = new Map<string, StoredHostRoom>();
  private readonly memoryMedia = new Map<string, StoredMediaRecord>();
  private readonly idbFactory: IDBFactory | null;

  public constructor(idbFactory?: IDBFactory | null) {
    if (idbFactory !== undefined) {
      this.idbFactory = idbFactory;
    } else if (typeof globalThis.indexedDB !== "undefined") {
      this.idbFactory = globalThis.indexedDB;
    } else {
      this.idbFactory = null;
    }
  }

  /**
   * Saves or updates the full room configuration, items, and grades for a host room.
   *
   * @param room persisted host room record
   */
  public async saveRoomState(room: StoredHostRoom): Promise<void> {
    const cloned = cloneStoredRoom(room);
    this.memoryRooms.set(room.roomId, cloned);
    const db = await this.openDatabase();
    if (db === null) {
      return;
    }
    try {
      await runIdbTransaction(db, [ROOMS_STORE], "readwrite", (tx) => {
        tx.objectStore(ROOMS_STORE).put(cloned);
      });
    } finally {
      db.close();
    }
  }

  /**
   * Loads a stored host room by identifier.
   *
   * @param roomId room identifier
   * @returns StoredHostRoom or null when not found
   */
  public async loadRoomState(roomId: string): Promise<StoredHostRoom | null> {
    const cached = this.memoryRooms.get(roomId);
    const db = await this.openDatabase();
    if (db === null) {
      return cached !== undefined ? cloneStoredRoom(cached) : null;
    }
    try {
      const record = await readSingleIdbRecord<StoredHostRoom>(
        db,
        ROOMS_STORE,
        roomId,
      );
      if (record !== null) {
        this.memoryRooms.set(roomId, cloneStoredRoom(record));
        return cloneStoredRoom(record);
      }
      return cached !== undefined ? cloneStoredRoom(cached) : null;
    } finally {
      db.close();
    }
  }

  /**
   * Deletes a stored host room and all associated binary media entries.
   *
   * @param roomId room identifier
   */
  public async deleteRoomState(roomId: string): Promise<void> {
    this.memoryRooms.delete(roomId);
    const keyPrefix = `${roomId}:`;
    for (const key of Array.from(this.memoryMedia.keys())) {
      if (key.startsWith(keyPrefix)) {
        this.memoryMedia.delete(key);
      }
    }
    const db = await this.openDatabase();
    if (db === null) {
      return;
    }
    try {
      const mediaKeys = await readAllIdbKeys(db, MEDIA_STORE);
      await runIdbTransaction(
        db,
        [ROOMS_STORE, MEDIA_STORE],
        "readwrite",
        (tx) => {
          tx.objectStore(ROOMS_STORE).delete(roomId);
          const mediaStore = tx.objectStore(MEDIA_STORE);
          for (const key of mediaKeys) {
            if (typeof key === "string" && key.startsWith(keyPrefix)) {
              mediaStore.delete(key);
            }
          }
        },
      );
    } finally {
      db.close();
    }
  }

  /**
   * Lists summaries of all locally persisted host rooms ordered by newest first.
   *
   * @returns array of RoomSummary objects
   */
  public async listRoomSummaries(): Promise<RoomSummary[]> {
    const db = await this.openDatabase();
    if (db === null) {
      return Array.from(this.memoryRooms.values())
        .map(toRoomSummary)
        .sort((left, right) => right.createdAt - left.createdAt);
    }
    try {
      const all = await readAllIdbRecords<StoredHostRoom>(db, ROOMS_STORE);
      return all
        .map(toRoomSummary)
        .sort((left, right) => right.createdAt - left.createdAt);
    } finally {
      db.close();
    }
  }

  /**
   * Persists binary media entries associated with items in a room.
   *
   * @param roomId room identifier
   * @param entries uploaded media entries
   */
  public async saveMediaEntries(
    roomId: string,
    entries: readonly MediaUploadEntry[],
  ): Promise<void> {
    if (entries.length === 0) {
      return;
    }
    const db = await this.openDatabase();
    try {
      for (const entry of entries) {
        const bytes = await readMediaUploadBytes(entry);
        const buffer = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(buffer).set(bytes);
        const record: StoredMediaRecord = {
          key: buildMediaKey(roomId, entry.itemId),
          roomId,
          itemId: entry.itemId,
          fileName: entry.fileName,
          mimeType: entry.mimeType,
          bytes: buffer,
        };
        if (db === null) {
          this.memoryMedia.set(record.key, record);
          continue;
        }
        await runIdbTransaction(db, [MEDIA_STORE], "readwrite", (tx) => {
          tx.objectStore(MEDIA_STORE).put(record);
        });
      }
    } finally {
      db?.close();
    }
  }

  /**
   * Loads binary media bytes for a single item in a room.
   *
   * @param roomId room identifier
   * @param itemId submission item identifier
   * @returns MediaUploadEntry or null when absent
   */
  public async loadMediaEntry(
    roomId: string,
    itemId: string,
  ): Promise<MediaUploadEntry | null> {
    const key = buildMediaKey(roomId, itemId);
    const cached = this.memoryMedia.get(key);
    const db = await this.openDatabase();
    if (db === null) {
      return cached !== undefined ? toMediaUploadEntry(cached) : null;
    }
    try {
      const record = await readSingleIdbRecord<StoredMediaRecord>(
        db,
        MEDIA_STORE,
        key,
      );
      if (record !== null) {
        return toMediaUploadEntry(record);
      }
      return cached !== undefined ? toMediaUploadEntry(cached) : null;
    } finally {
      db.close();
    }
  }

  /**
   * Deletes binary media bytes for a single item in a room.
   *
   * @param roomId room identifier
   * @param itemId submission item identifier
   */
  public async deleteMediaEntry(roomId: string, itemId: string): Promise<void> {
    const key = buildMediaKey(roomId, itemId);
    this.memoryMedia.delete(key);
    const db = await this.openDatabase();
    if (db === null) {
      return;
    }
    try {
      await runIdbTransaction(db, [MEDIA_STORE], "readwrite", (tx) => {
        tx.objectStore(MEDIA_STORE).delete(key);
      });
    } finally {
      db.close();
    }
  }

  private openDatabase(): Promise<IDBDatabase | null> {
    if (this.idbFactory === null) {
      return Promise.resolve(null);
    }
    const factory = this.idbFactory;
    return new Promise((resolve, reject) => {
      const request = factory.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (): void => {
        const db = request.result;
        if (!db.objectStoreNames.contains(ROOMS_STORE)) {
          db.createObjectStore(ROOMS_STORE, { keyPath: "roomId" });
        }
        if (!db.objectStoreNames.contains(MEDIA_STORE)) {
          db.createObjectStore(MEDIA_STORE, { keyPath: "key" });
        }
      };
      request.onsuccess = (): void => {
        resolve(request.result);
      };
      request.onerror = (): void => {
        reject(new Error("Failed to open IndexedDB storage."));
      };
    });
  }
}

function buildMediaKey(roomId: string, itemId: string): string {
  return `${roomId}:${itemId}`;
}

function toRoomSummary(room: StoredHostRoom): RoomSummary {
  return {
    roomId: room.roomId,
    title: room.config.title,
    hostName: room.config.hostName,
    createdAt: room.config.createdAt,
    itemCount: room.items.length,
    gradeCount: room.grades.length,
  };
}

function toMediaUploadEntry(record: StoredMediaRecord): MediaUploadEntry {
  return {
    itemId: record.itemId,
    fileName: record.fileName,
    mimeType: record.mimeType,
    bytes: new Uint8Array(record.bytes.slice(0)),
  };
}

function cloneStoredRoom(room: StoredHostRoom): StoredHostRoom {
  const cloned = structuredClone(room);
  const legacyPasswordHash = cloned.config.passwordHash;
  if (legacyPasswordHash !== undefined) {
    cloned.passwordHash ??= legacyPasswordHash;
    delete cloned.config.passwordHash;
  }
  return cloned;
}

function runIdbTransaction(
  db: IDBDatabase,
  storeNames: string[],
  mode: IDBTransactionMode,
  executor: (transaction: IDBTransaction) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeNames, mode);
    executor(transaction);
    transaction.oncomplete = (): void => {
      resolve();
    };
    transaction.onerror = (): void => {
      reject(new Error("IndexedDB transaction failed."));
    };
    transaction.onabort = (): void => {
      reject(new Error("IndexedDB transaction aborted."));
    };
  });
}

function readSingleIdbRecord<T>(
  db: IDBDatabase,
  storeName: string,
  key: string,
): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([storeName], "readonly");
    const request = transaction.objectStore(storeName).get(key);
    request.onsuccess = (): void => {
      const value = request.result as T | undefined;
      resolve(value ?? null);
    };
    request.onerror = (): void => {
      reject(new Error(`Failed to read key ${key} from ${storeName}.`));
    };
  });
}

function readAllIdbRecords<T>(
  db: IDBDatabase,
  storeName: string,
): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([storeName], "readonly");
    const request = transaction.objectStore(storeName).getAll();
    request.onsuccess = (): void => {
      resolve((request.result as T[] | undefined) ?? []);
    };
    request.onerror = (): void => {
      reject(new Error(`Failed to list records in ${storeName}.`));
    };
  });
}

function readAllIdbKeys(
  db: IDBDatabase,
  storeName: string,
): Promise<IDBValidKey[]> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([storeName], "readonly");
    const request = transaction.objectStore(storeName).getAllKeys();
    request.onsuccess = (): void => {
      resolve(request.result);
    };
    request.onerror = (): void => {
      reject(new Error(`Failed to list keys in ${storeName}.`));
    };
  });
}
