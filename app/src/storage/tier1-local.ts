import { decodePortableBundle, encodePortableBundle, validatePortableBundle } from './bundle.ts';
import {
  StorageError,
  isQuotaExceededError,
  type ChangeListener,
  type FactoryStorageAdapter,
  type PortableBundle,
  type StoredRecord,
} from './types.ts';

/**
 * Tier 1: Solo / Personal ($0 forever)
 * Adapted from `/opt/factoryd/factories/native-modules/current/storage/tier1-local.ts`
 * with strict bundle validation and quota-safe error reporting.
 */
export class LocalShareAdapter<T = Record<string, unknown>> implements FactoryStorageAdapter<T> {
  readonly tier = 1 as const;
  private readonly key: string;
  private readonly appId: string;
  private readonly listeners = new Set<ChangeListener<T>>();

  constructor(appId: string) {
    this.appId = appId;
    this.key = `cmf:t1:${appId}:v1`;
  }

  private readMap(): Record<string, StoredRecord<T>> {
    try {
      const raw = globalThis.localStorage?.getItem(this.key);
      return raw ? (JSON.parse(raw) as Record<string, StoredRecord<T>>) : {};
    } catch {
      return {};
    }
  }

  private writeMap(map: Record<string, StoredRecord<T>>): void {
    try {
      globalThis.localStorage?.setItem(this.key, JSON.stringify(map));
    } catch (error) {
      if (isQuotaExceededError(error)) {
        throw new StorageError('QUOTA_EXCEEDED', 'Local storage quota exceeded.', error);
      }
      throw new StorageError('BACKEND_UNAVAILABLE', 'Unable to write to local storage.', error);
    }
    const sorted = this.sortRecords(map);
    for (const fn of this.listeners) fn(sorted);
  }

  private sortRecords(map: Record<string, StoredRecord<T>>): StoredRecord<T>[] {
    return Object.values(map).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async list(): Promise<StoredRecord<T>[]> {
    return this.sortRecords(this.readMap());
  }

  async get(id: string): Promise<StoredRecord<T> | null> {
    return this.readMap()[id] ?? null;
  }

  async upsert(id: string, data: T): Promise<StoredRecord<T>> {
    const map = this.readMap();
    const rec: StoredRecord<T> = { id, updatedAt: new Date().toISOString(), data };
    map[id] = rec;
    this.writeMap(map);
    return rec;
  }

  async remove(id: string): Promise<boolean> {
    const map = this.readMap();
    if (!(id in map)) return false;
    delete map[id];
    this.writeMap(map);
    return true;
  }

  subscribe(listener: ChangeListener<T>): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async exportBundle(): Promise<PortableBundle<T>> {
    return {
      schemaVersion: 1,
      appId: this.appId,
      exportedAt: new Date().toISOString(),
      records: await this.list(),
    };
  }

  async importBundle(bundle: PortableBundle<T>, mode: 'merge' | 'replace' = 'merge'): Promise<number> {
    const validated = validatePortableBundle(bundle as PortableBundle<T & { readonly id: string }>);
    const map: Record<string, StoredRecord<T>> = mode === 'replace' ? {} : this.readMap();
    let count = 0;
    for (const rec of validated.records) {
      const prev = map[rec.id];
      if (!prev || rec.updatedAt >= prev.updatedAt) {
        map[rec.id] = rec as StoredRecord<T>;
        count += 1;
      }
    }
    this.writeMap(map);
    return count;
  }

  async exportBytes(): Promise<Uint8Array> {
    return encodePortableBundle(await this.exportBundle());
  }

  async importBytes(bytes: Uint8Array, mode: 'merge' | 'replace' = 'merge'): Promise<number> {
    const validated = decodePortableBundle(bytes);
    return this.importBundle(validated as PortableBundle<T>, mode);
  }
}
