import { StorageError, type PortableBundle, type StoredRecord } from './types.ts';

export const DEFAULT_APP_ID = 'technical-visual-explainer';
export const BUNDLE_SCHEMA_VERSION = 1;

export type RecordValidator<T> = (value: unknown) => value is T;

export function extractUpdatedAt(value: unknown): string {
  if (value && typeof value === 'object' && 'updatedAt' in value) {
    const candidate = (value as { updatedAt?: unknown }).updatedAt;
    if (typeof candidate === 'string' && candidate.length > 0) {
      return candidate;
    }
  }
  return new Date(0).toISOString();
}

export function sortByUpdatedDesc<T>(records: readonly StoredRecord<T>[]): StoredRecord<T>[] {
  return [...records].sort((a, b) => {
    const cmp = b.updatedAt.localeCompare(a.updatedAt);
    return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
  });
}

export function buildPortableBundle<T extends { readonly id: string }>(
  items: readonly T[],
  appId: string = DEFAULT_APP_ID,
): PortableBundle<T> {
  const records: StoredRecord<T>[] = items.map((item) => ({
    id: item.id,
    updatedAt: extractUpdatedAt(item),
    data: item,
  }));
  return {
    schemaVersion: BUNDLE_SCHEMA_VERSION,
    appId,
    exportedAt: new Date().toISOString(),
    records: sortByUpdatedDesc(records),
  };
}

export function encodePortableBundle<T>(bundle: PortableBundle<T>): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(bundle));
}

export function validatePortableBundle<T extends { readonly id: string }>(
  raw: unknown,
  validateData?: RecordValidator<T>,
): PortableBundle<T> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new StorageError('INVALID_BUNDLE', 'Bundle must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== BUNDLE_SCHEMA_VERSION) {
    throw new StorageError(
      'INVALID_BUNDLE',
      `Unsupported bundle schema version: ${String(obj.schemaVersion)}.`,
    );
  }
  if (typeof obj.appId !== 'string' || obj.appId.trim().length === 0) {
    throw new StorageError('INVALID_BUNDLE', 'Bundle is missing a valid appId.');
  }
  if (typeof obj.exportedAt !== 'string' || Number.isNaN(Date.parse(obj.exportedAt))) {
    throw new StorageError('INVALID_BUNDLE', 'Bundle is missing a valid exportedAt timestamp.');
  }
  if (!Array.isArray(obj.records)) {
    throw new StorageError('INVALID_BUNDLE', 'Bundle records must be an array.');
  }

  const validatedRecords: StoredRecord<T>[] = [];
  for (let i = 0; i < obj.records.length; i += 1) {
    const rec = obj.records[i];
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
      throw new StorageError('INVALID_BUNDLE', `Record at index ${i} is not an object.`);
    }
    const r = rec as Record<string, unknown>;
    if (typeof r.id !== 'string' || r.id.trim().length === 0) {
      throw new StorageError('INVALID_BUNDLE', `Record at index ${i} is missing a valid id.`);
    }
    if (typeof r.updatedAt !== 'string' || Number.isNaN(Date.parse(r.updatedAt))) {
      throw new StorageError('INVALID_BUNDLE', `Record "${r.id}" has an invalid updatedAt timestamp.`);
    }
    if (!r.data || typeof r.data !== 'object' || Array.isArray(r.data)) {
      throw new StorageError('INVALID_BUNDLE', `Record "${r.id}" is missing a valid data payload.`);
    }
    const dataObj = r.data as Record<string, unknown>;
    if (dataObj.id !== r.id) {
      throw new StorageError('INVALID_BUNDLE', `Record "${r.id}" payload id mismatch.`);
    }
    if (validateData && !validateData(r.data)) {
      throw new StorageError('INVALID_BUNDLE', `Record "${r.id}" failed schema validation.`);
    }
    validatedRecords.push({
      id: r.id,
      updatedAt: r.updatedAt,
      data: r.data as T,
    });
  }

  return {
    schemaVersion: BUNDLE_SCHEMA_VERSION,
    appId: obj.appId,
    exportedAt: obj.exportedAt,
    records: validatedRecords,
  };
}

export function decodePortableBundle<T extends { readonly id: string }>(
  bytes: Uint8Array,
  validateData?: RecordValidator<T>,
): PortableBundle<T> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    throw new StorageError('INVALID_BUNDLE', 'Bundle payload is empty.');
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    throw new StorageError('INVALID_BUNDLE', 'Bundle is not valid UTF-8.', error);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new StorageError('INVALID_BUNDLE', 'Bundle is not valid JSON.', error);
  }
  return validatePortableBundle<T>(parsed, validateData);
}

/**
 * Default validator for Project-shaped records: verifies core fields when present,
 * or accepts any object with string `id` if not a full Project.
 */
export function isValidProjectRecord(value: unknown): value is { readonly id: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || v.id.trim().length === 0) return false;
  // If this looks like a Project (has schemaVersion or outline or source), validate required sections
  if ('schemaVersion' in v || 'outline' in v || 'source' in v || 'settings' in v) {
    if (typeof v.schemaVersion !== 'number' || v.schemaVersion < 1) return false;
    if (typeof v.title !== 'string') return false;
    if (!v.source || typeof v.source !== 'object') return false;
    if (!v.outline || typeof v.outline !== 'object') return false;
    if (!v.settings || typeof v.settings !== 'object') return false;
  }
  return true;
}
