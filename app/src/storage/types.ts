import type { StorageAdapter } from '../contracts/platform.ts';

/**
 * Factory 4-Tier StorageAdapter record envelope.
 * Preserved from `/opt/factoryd/factories/native-modules/current/storage/types.ts`.
 */
export interface StoredRecord<T = Record<string, unknown>> {
  id: string;
  updatedAt: string;
  data: T;
}

export interface PortableBundle<T = Record<string, unknown>> {
  schemaVersion: number;
  appId: string;
  exportedAt: string;
  records: StoredRecord<T>[];
}

export type ChangeListener<T> = (records: StoredRecord<T>[]) => void;

export interface FactoryStorageAdapter<T = Record<string, unknown>> {
  readonly tier: 1 | 2 | 3 | 4;
  list(): Promise<StoredRecord<T>[]>;
  get(id: string): Promise<StoredRecord<T> | null>;
  upsert(id: string, data: T): Promise<StoredRecord<T>>;
  remove(id: string): Promise<boolean>;
  subscribe(listener: ChangeListener<T>): () => void;
  exportBundle(): Promise<PortableBundle<T>>;
  importBundle(bundle: PortableBundle<T>, mode?: 'merge' | 'replace'): Promise<number>;
}

export type StorageErrorCode =
  | 'MIGRATION_FAILED'
  | 'INVALID_BUNDLE'
  | 'QUOTA_EXCEEDED'
  | 'CORRUPT_DATA'
  | 'BACKEND_UNAVAILABLE';

export class StorageError extends Error {
  readonly code: StorageErrorCode;
  readonly causeDetail?: unknown;

  constructor(code: StorageErrorCode, message: string, causeDetail?: unknown) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
    this.causeDetail = causeDetail;
  }
}

export interface MigrationStep<TContext = unknown> {
  readonly version: number;
  readonly description: string;
  migrate(context: TContext): void | Promise<void>;
}

export interface StorageHealth {
  readonly tier: StorageAdapter<{ readonly id: string }>['tier'];
  readonly schemaVersion: number;
  readonly healthy: boolean;
  readonly lastError: StorageError | null;
}

export interface ProjectStorageAdapter<T extends { readonly id: string }> extends StorageAdapter<T> {
  getHealth(): Promise<StorageHealth>;
  exportPortableBundle(): Promise<PortableBundle<T>>;
  importPortableBundle(bundle: PortableBundle<T>, mode?: 'merge' | 'replace'): Promise<number>;
}

export function isQuotaExceededError(error: unknown): boolean {
  if (error instanceof StorageError && error.code === 'QUOTA_EXCEEDED') return true;
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    return error.name === 'QuotaExceededError' || error.code === 22 || error.code === 1014;
  }
  if (error && typeof error === 'object') {
    const record = error as { name?: unknown; code?: unknown; message?: unknown };
    if (record.name === 'QuotaExceededError' || record.code === 'QUOTA_EXCEEDED' || record.code === 'SQLITE_FULL') {
      return true;
    }
    if (typeof record.message === 'string' && /quota|storage full|sqlite_full/i.test(record.message)) {
      return true;
    }
  }
  return false;
}
