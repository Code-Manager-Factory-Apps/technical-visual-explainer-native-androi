import { isTauriRuntime } from '../runtime/native-gate.ts';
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
  type PortableBundle,
  type ProjectStorageAdapter,
  type StorageErrorCode,
  type StorageHealth,
  type StoredRecord,
} from './types.ts';

export type TauriInvokeFn = <R = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<R>;

export interface SqliteAdapterOptions<T extends { readonly id: string }> {
  readonly appId?: string;
  readonly invoke?: TauriInvokeFn;
  readonly validateRecord?: RecordValidator<T>;
}

const KNOWN_ERROR_CODES = new Set<StorageErrorCode>([
  'MIGRATION_FAILED',
  'INVALID_BUNDLE',
  'QUOTA_EXCEEDED',
  'CORRUPT_DATA',
  'BACKEND_UNAVAILABLE',
]);

function mapNativeError(error: unknown, fallbackCode: StorageErrorCode = 'BACKEND_UNAVAILABLE'): StorageError {
  if (error instanceof StorageError) return error;
  if (isQuotaExceededError(error)) {
    return new StorageError(
      'QUOTA_EXCEEDED',
      'Local SQLite storage limit reached. Export a portable backup.',
      error,
    );
  }
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : error && typeof error === 'object' && 'message' in error
          ? String((error as { message: unknown }).message)
          : 'Native SQLite storage operation failed.';

  if (error && typeof error === 'object' && 'code' in error) {
    const code = String((error as { code: unknown }).code) as StorageErrorCode;
    if (KNOWN_ERROR_CODES.has(code)) {
      return new StorageError(code, message, error);
    }
  }

  for (const code of KNOWN_ERROR_CODES) {
    if (message.includes(code)) {
      return new StorageError(code, message, error);
    }
  }

  return new StorageError(fallbackCode, message, error);
}

/**
 * Native-local transactional StorageAdapter backed by Tauri SQLite commands.
 * Guards all native `invoke` calls behind `isTauriRuntime()` unless a test bridge is injected.
 */
export class SqliteTauriStorageAdapter<T extends { readonly id: string }>
  implements ProjectStorageAdapter<T>
{
  readonly tier = 'native-local' as const;

  private readonly appId: string;
  private readonly injectedInvoke: TauriInvokeFn | undefined;
  private readonly validateRecord: RecordValidator<T>;
  private readonly listeners = new Set<(values: readonly T[]) => void>();
  private lastError: StorageError | null = null;

  constructor(options: SqliteAdapterOptions<T> = {}) {
    this.appId = options.appId ?? DEFAULT_APP_ID;
    this.injectedInvoke = options.invoke;
    this.validateRecord = options.validateRecord ?? (isValidProjectRecord as RecordValidator<T>);
  }

  private async callNative<R>(cmd: string, args?: Record<string, unknown>): Promise<R> {
    if (this.injectedInvoke) {
      return this.injectedInvoke<R>(cmd, args);
    }
    if (!isTauriRuntime()) {
      throw new StorageError('BACKEND_UNAVAILABLE', 'Tauri runtime is not available.');
    }
    const tauriCore = (await import('@tauri-apps/api/core')) as { invoke: TauriInvokeFn };
    if (!isTauriRuntime()) {
      throw new StorageError('BACKEND_UNAVAILABLE', 'Tauri runtime is not available.');
    }
    return tauriCore.invoke<R>(cmd, args);
  }

  private async notifyListeners(): Promise<void> {
    if (this.listeners.size === 0) return;
    const items = await this.list();
    for (const listener of this.listeners) {
      listener(items);
    }
  }

  async getHealth(): Promise<StorageHealth> {
    try {
      const result = await this.callNative<{
        schemaVersion: number;
        healthy: boolean;
        lastError?: string | null;
      }>('storage_health');
      return {
        tier: this.tier,
        schemaVersion: result.schemaVersion,
        healthy: result.healthy,
        lastError: result.lastError
          ? new StorageError('BACKEND_UNAVAILABLE', result.lastError)
          : this.lastError,
      };
    } catch (error) {
      const err = mapNativeError(error);
      this.lastError = err;
      return {
        tier: this.tier,
        schemaVersion: 1,
        healthy: false,
        lastError: err,
      };
    }
  }

  async list(): Promise<readonly T[]> {
    try {
      const records = await this.callNative<StoredRecord<T>[]>('storage_list');
      this.lastError = null;
      return sortByUpdatedDesc(records).map((r) => r.data);
    } catch (error) {
      const err = mapNativeError(error);
      this.lastError = err;
      throw err;
    }
  }

  async get(id: string): Promise<T | null> {
    try {
      const record = await this.callNative<StoredRecord<T> | null>('storage_get', { id });
      this.lastError = null;
      return record ? record.data : null;
    } catch (error) {
      const err = mapNativeError(error);
      this.lastError = err;
      throw err;
    }
  }

  async upsert(value: T): Promise<void> {
    const record: StoredRecord<T> = {
      id: value.id,
      updatedAt: extractUpdatedAt(value),
      data: value,
    };
    try {
      await this.callNative<void>('storage_upsert', { record });
      this.lastError = null;
    } catch (error) {
      const err = mapNativeError(error);
      this.lastError = err;
      throw err;
    }
    await this.notifyListeners();
  }

  async remove(id: string): Promise<void> {
    try {
      await this.callNative<boolean>('storage_remove', { id });
      this.lastError = null;
    } catch (error) {
      const err = mapNativeError(error);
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
    try {
      const raw = await this.callNative<PortableBundle<T> | string>('storage_export_bundle');
      const parsed = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw;
      return validatePortableBundle<T>(parsed, this.validateRecord);
    } catch (error) {
      if (error instanceof StorageError) throw error;
      // Fallback to listing if native export command returns records only.
      const items = await this.list();
      return buildPortableBundle(items, this.appId);
    }
  }

  async exportBundle(): Promise<Uint8Array> {
    const bundle = await this.exportPortableBundle();
    return encodePortableBundle(bundle);
  }

  async importPortableBundle(bundle: PortableBundle<T>, mode: 'merge' | 'replace' = 'merge'): Promise<number> {
    const validated = validatePortableBundle<T>(bundle, this.validateRecord);
    try {
      const count = await this.callNative<number>('storage_import_bundle', {
        bundle: validated,
        mode,
      });
      this.lastError = null;
      await this.notifyListeners();
      return count;
    } catch (error) {
      const err = mapNativeError(error);
      this.lastError = err;
      throw err;
    }
  }

  async importBundle(data: Uint8Array, mode: 'merge' | 'replace' = 'merge'): Promise<void> {
    const validated = decodePortableBundle<T>(data, this.validateRecord);
    await this.importPortableBundle(validated, mode);
  }
}
