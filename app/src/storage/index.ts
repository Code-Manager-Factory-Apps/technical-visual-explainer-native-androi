import { isTauriRuntime } from '../runtime/native-gate.ts';
import { IndexedDbStorageAdapter, type IndexedDbAdapterOptions } from './indexeddb-adapter.ts';
import { SqliteTauriStorageAdapter, type SqliteAdapterOptions } from './sqlite-adapter.ts';
import { LocalShareAdapter } from './tier1-local.ts';
import { StorageError, type FactoryStorageAdapter, type ProjectStorageAdapter } from './types.ts';

export * from './types.ts';
export * from './bundle.ts';
export {
  DEFAULT_IDB_MIGRATIONS,
  DEFAULT_IDB_NAME,
  DEFAULT_IDB_SCHEMA_VERSION,
  DEFAULT_IDB_STORE,
  IndexedDbStorageAdapter,
  type IDBUpgradeContext,
  type IndexedDbAdapterOptions,
} from './indexeddb-adapter.ts';
export {
  SqliteTauriStorageAdapter,
  type SqliteAdapterOptions,
  type TauriInvokeFn,
} from './sqlite-adapter.ts';
export { LocalShareAdapter } from './tier1-local.ts';

export interface ProjectStorageOptions<T extends { readonly id: string }> {
  readonly appId?: string;
  readonly indexedDb?: IndexedDbAdapterOptions<T>;
  readonly sqlite?: SqliteAdapterOptions<T>;
  readonly forceBackend?: 'indexeddb' | 'sqlite';
}

/**
 * Creates the runtime-appropriate Tier 1 ProjectStorageAdapter:
 * - Tauri native: transactional SQLite via guarded Tauri invoke bridge
 * - Browser / standalone web: transactional IndexedDB
 */
export function createProjectStorageAdapter<T extends { readonly id: string }>(
  options: ProjectStorageOptions<T> = {},
): ProjectStorageAdapter<T> {
  const useSqlite =
    options.forceBackend === 'sqlite' ||
    (options.forceBackend !== 'indexeddb' && isTauriRuntime());

  if (useSqlite) {
    return new SqliteTauriStorageAdapter<T>({
      appId: options.appId,
      ...options.sqlite,
    });
  }

  return new IndexedDbStorageAdapter<T>({
    appId: options.appId,
    ...options.indexedDb,
  });
}

export type AdapterOptions =
  | { readonly tier: 1; readonly appId: string }
  | { readonly tier: 2; readonly roomId: string }
  | { readonly tier: 3; readonly url: string }
  | { readonly tier: 4; readonly url: string };

/**
 * Factory compatibility entry point.
 * Tiers 3 and 4 remain interface options only (zero hosted DBs).
 * Tier 2 P2P replication wraps a Tier 1 ProjectStorageAdapter via `src/replication`.
 */
export function createStorageAdapter<T = Record<string, unknown>>(
  opts: AdapterOptions,
): FactoryStorageAdapter<T> {
  if (opts.tier === 1) {
    return new LocalShareAdapter<T>(opts.appId);
  }
  if (opts.tier === 2) {
    throw new StorageError(
      'BACKEND_UNAVAILABLE',
      'Tier 2 P2P replication wraps a local ProjectStorageAdapter via src/replication.',
    );
  }
  throw new StorageError(
    'BACKEND_UNAVAILABLE',
    `Tier ${opts.tier} is an interface option only; this app runs 100% offline with no hosted database.`,
  );
}
