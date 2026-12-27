import {
  DEFAULT_APP_ID,
  buildPortableBundle,
  decodePortableBundle,
  encodePortableBundle,
  extractUpdatedAt,
  isValidProjectRecord,
  sortByUpdatedDesc,
  validatePortableBundle,
  type RecordValidator,
} from './bundle.ts';
import {
  StorageError,
  isQuotaExceededError,
  type MigrationStep,
  type PortableBundle,
  type ProjectStorageAdapter,
  type StorageHealth,
  type StoredRecord,
} from './types.ts';

export const DEFAULT_IDB_NAME = 'technical-visual-explainer-db';
export const DEFAULT_IDB_STORE = 'projects';
export const DEFAULT_IDB_SCHEMA_VERSION = 1;

export interface IDBUpgradeContext {
  readonly db: IDBDatabase;
  readonly transaction: IDBTransaction;
  readonly oldVersion: number;
  readonly newVersion: number;
}

export const DEFAULT_IDB_MIGRATIONS: readonly MigrationStep<IDBUpgradeContext>[] = [
  {
    version: 1,
    description: 'Create projects and metadata object stores',
    migrate({ db }) {
      if (!db.objectStoreNames.contains(DEFAULT_IDB_STORE)) {
        const store = db.createObjectStore(DEFAULT_IDB_STORE, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    },
  },
];

export interface IndexedDbAdapterOptions<T extends { readonly id: string }> {
  readonly dbName?: string;
  readonly storeName?: string;
  readonly appId?: string;
  readonly schemaVersion?: number;
  readonly migrations?: readonly MigrationStep<IDBUpgradeContext>[];
  readonly indexedDB?: IDBFactory;
  readonly validateRecord?: RecordValidator<T>;
}

function idbRequestToPromise<R>(request: IDBRequest<R>): Promise<R> {
  return new Promise<R>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionCompletePromise(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Browser-local transactional StorageAdapter backed by IndexedDB.
 * Supports atomic schema migrations, quota-safe transactions, and portable bundles.
 */
export class IndexedDbStorageAdapter<T extends { readonly id: string }>
  implements ProjectStorageAdapter<T>
{
  readonly tier = 'browser-local' as const;

  private readonly dbName: string;
  private readonly storeName: string;
  private readonly appId: string;
  private readonly schemaVersion: number;
  private readonly migrations: readonly MigrationStep<IDBUpgradeContext>[];
  private readonly idbFactory: IDBFactory | undefined;
  private readonly validateRecord: RecordValidator<T>;
  private readonly listeners = new Set<(values: readonly T[]) => void>();

  private dbPromise: Promise<IDBDatabase> | null = null;
  private dbInstance: IDBDatabase | null = null;
  private lastError: StorageError | null = null;

  constructor(options: IndexedDbAdapterOptions<T> = {}) {
    this.dbName = options.dbName ?? DEFAULT_IDB_NAME;
    this.storeName = options.storeName ?? DEFAULT_IDB_STORE;
    this.appId = options.appId ?? DEFAULT_APP_ID;
    this.schemaVersion = options.schemaVersion ?? DEFAULT_IDB_SCHEMA_VERSION;
    this.migrations = [...(options.migrations ?? DEFAULT_IDB_MIGRATIONS)].sort(
      (a, b) => a.version - b.version,
    );
    this.idbFactory = options.indexedDB ?? (typeof globalThis !== 'undefined' ? globalThis.indexedDB : undefined);
    this.validateRecord = options.validateRecord ?? (isValidProjectRecord as RecordValidator<T>);
  }

  private openDatabase(): Promise<IDBDatabase> {
    if (this.dbInstance) return Promise.resolve(this.dbInstance);
    if (this.dbPromise) return this.dbPromise;

    if (!this.idbFactory) {
      const err = new StorageError('BACKEND_UNAVAILABLE', 'IndexedDB is not available in this environment.');
      this.lastError = err;
      return Promise.reject(err);
    }

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      let migrationError: StorageError | null = null;
      const request = this.idbFactory!.open(this.dbName, this.schemaVersion);

      request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
        const db = request.result;
        const tx = request.transaction;
        if (!tx) {
          migrationError = new StorageError('MIGRATION_FAILED', 'Missing upgrade transaction.');
          return;
        }
        const oldVersion = event.oldVersion;
        const newVersion = event.newVersion ?? this.schemaVersion;
        try {
          for (const step of this.migrations) {
            if (step.version > oldVersion && step.version <= newVersion) {
              const maybePromise = step.migrate({ db, transaction: tx, oldVersion, newVersion });
              if (maybePromise && typeof (maybePromise as Promise<void>).then === 'function') {
                throw new StorageError(
                  'MIGRATION_FAILED',
                  `IndexedDB migration v${step.version} must be synchronous to remain atomic.`,
                );
              }
            }
          }
        } catch (error) {
          migrationError =
            error instanceof StorageError
              ? error
              : new StorageError(
                  'MIGRATION_FAILED',
                  `Schema migration failed: ${error instanceof Error ? error.message : String(error)}`,
                  error,
                );
          try {
            tx.abort();
          } catch {
            // Transaction may already be aborting.
          }
        }
      };

      request.onsuccess = () => {
        if (migrationError) {
          this.dbPromise = null;
          this.lastError = migrationError;
          reject(migrationError);
          return;
        }
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          if (this.dbInstance === db) {
            this.dbInstance = null;
            this.dbPromise = null;
          }
        };
        this.dbInstance = db;
        this.lastError = null;
        resolve(db);
      };

      request.onerror = () => {
        this.dbPromise = null;
        const err =
          migrationError ??
          new StorageError(
            isQuotaExceededError(request.error) ? 'QUOTA_EXCEEDED' : 'MIGRATION_FAILED',
            request.error?.message ?? 'Failed to open IndexedDB database.',
            request.error,
          );
        this.lastError = err;
        reject(err);
      };

      request.onblocked = () => {
        this.dbPromise = null;
        const err = new StorageError('BACKEND_UNAVAILABLE', 'IndexedDB upgrade was blocked by another connection.');
        this.lastError = err;
        reject(err);
      };
    });

    return this.dbPromise;
  }

  async close(): Promise<void> {
    if (this.dbInstance) {
      this.dbInstance.close();
      this.dbInstance = null;
    }
    this.dbPromise = null;
  }

  async getHealth(): Promise<StorageHealth> {
    try {
      const db = await this.openDatabase();
      return {
        tier: this.tier,
        schemaVersion: db.version,
        healthy: true,
        lastError: this.lastError,
      };
    } catch (error) {
      const storageErr =
        error instanceof StorageError
          ? error
          : new StorageError('BACKEND_UNAVAILABLE', 'IndexedDB health check failed.', error);
      this.lastError = storageErr;
      return {
        tier: this.tier,
        schemaVersion: this.schemaVersion,
        healthy: false,
        lastError: storageErr,
      };
    }
  }

  private async readAllRecords(db: IDBDatabase): Promise<StoredRecord<T>[]> {
    const tx = db.transaction(this.storeName, 'readonly');
    const store = tx.objectStore(this.storeName);
    const raw = (await idbRequestToPromise(store.getAll())) as StoredRecord<T>[];
    await transactionCompletePromise(tx);
    return sortByUpdatedDesc(raw);
  }

  private async notifyListeners(): Promise<void> {
    if (this.listeners.size === 0) return;
    const items = await this.list();
    for (const listener of this.listeners) {
      listener(items);
    }
  }

  async list(): Promise<readonly T[]> {
    const db = await this.openDatabase();
    const records = await this.readAllRecords(db);
    return records.map((r) => r.data);
  }

  async get(id: string): Promise<T | null> {
    const db = await this.openDatabase();
    const tx = db.transaction(this.storeName, 'readonly');
    const store = tx.objectStore(this.storeName);
    const record = (await idbRequestToPromise(store.get(id))) as StoredRecord<T> | undefined;
    await transactionCompletePromise(tx);
    return record ? record.data : null;
  }

  async upsert(value: T): Promise<void> {
    const db = await this.openDatabase();
    const tx = db.transaction(this.storeName, 'readwrite');
    const store = tx.objectStore(this.storeName);
    const record: StoredRecord<T> = {
      id: value.id,
      updatedAt: extractUpdatedAt(value),
      data: value,
    };

    try {
      const done = transactionCompletePromise(tx);
      done.catch(() => {});
      await idbRequestToPromise(store.put(record));
      await done;
      this.lastError = null;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // Ignore if already aborted.
      }
      const err = isQuotaExceededError(error)
        ? new StorageError('QUOTA_EXCEEDED', 'Browser storage quota exceeded. Export a portable backup.', error)
        : new StorageError('BACKEND_UNAVAILABLE', 'Failed to save project to IndexedDB.', error);
      this.lastError = err;
      throw err;
    }

    await this.notifyListeners();
  }

  async remove(id: string): Promise<void> {
    const db = await this.openDatabase();
    const tx = db.transaction(this.storeName, 'readwrite');
    const store = tx.objectStore(this.storeName);
    try {
      const done = transactionCompletePromise(tx);
      done.catch(() => {});
      await idbRequestToPromise(store.delete(id));
      await done;
      this.lastError = null;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // Ignore if already aborted.
      }
      const err = new StorageError('BACKEND_UNAVAILABLE', 'Failed to remove project from IndexedDB.', error);
      this.lastError = err;
      throw err;
    }

    await this.notifyListeners();
  }

  subscribe(listener: (values: readonly T[]) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async exportPortableBundle(): Promise<PortableBundle<T>> {
    const items = await this.list();
    return buildPortableBundle(items, this.appId);
  }

  async exportBundle(): Promise<Uint8Array> {
    const bundle = await this.exportPortableBundle();
    return encodePortableBundle(bundle);
  }

  async importPortableBundle(bundle: PortableBundle<T>, mode: 'merge' | 'replace' = 'merge'): Promise<number> {
    const validated = validatePortableBundle<T>(bundle, this.validateRecord);
    const db = await this.openDatabase();
    const tx = db.transaction(this.storeName, 'readwrite');
    const store = tx.objectStore(this.storeName);
    let count = 0;

    try {
      const done = transactionCompletePromise(tx);
      done.catch(() => {});
      const existingMap = new Map<string, StoredRecord<T>>();

      if (mode === 'merge') {
        const existing = (await idbRequestToPromise(store.getAll())) as StoredRecord<T>[];
        for (const rec of existing) {
          existingMap.set(rec.id, rec);
        }
      } else {
        await idbRequestToPromise(store.clear());
      }

      for (const rec of validated.records) {
        const prev = existingMap.get(rec.id);
        if (mode === 'replace' || !prev || rec.updatedAt >= prev.updatedAt) {
          await idbRequestToPromise(store.put(rec));
          existingMap.set(rec.id, rec);
          count += 1;
        }
      }

      await done;
      this.lastError = null;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // Transaction already aborted; prior records remain intact.
      }
      const err = isQuotaExceededError(error)
        ? new StorageError(
            'QUOTA_EXCEEDED',
            'Storage quota exceeded during import. Prior records were preserved.',
            error,
          )
        : error instanceof StorageError
          ? error
          : new StorageError('BACKEND_UNAVAILABLE', 'Import failed; prior records were preserved.', error);
      this.lastError = err;
      throw err;
    }

    await this.notifyListeners();
    return count;
  }

  async importBundle(data: Uint8Array, mode: 'merge' | 'replace' = 'merge'): Promise<void> {
    const validated = decodePortableBundle<T>(data, this.validateRecord);
    await this.importPortableBundle(validated, mode);
  }
}
