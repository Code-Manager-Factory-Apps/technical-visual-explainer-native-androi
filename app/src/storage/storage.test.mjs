import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_IDB_MIGRATIONS,
  DEFAULT_IDB_STORE,
  IndexedDbStorageAdapter,
  SqliteTauriStorageAdapter,
  StorageError,
  createProjectStorageAdapter,
  createStorageAdapter,
} from './index.ts';

function makeProject(id, title, updatedAt, overrides = {}) {
  return {
    schemaVersion: 1,
    id,
    revision: overrides.revision ?? 1,
    title,
    updatedAt,
    source: overrides.source ?? {
      text: `1. Connect power to ${title}.\n2. Wait 30 s for green LED.`,
      kind: 'plain-text',
      pageOffsets: [0],
      fileName: `${id}.txt`,
    },
    outline: overrides.outline ?? {
      title,
      sections: [{ id: 'sec-1', heading: 'Setup', stepIds: ['step-1', 'step-2'] }],
      steps: [
        { id: 'step-1', title: 'Connect power', caption: `Plug in ${title}` },
        { id: 'step-2', title: 'Check LED', caption: 'Wait 30 s for solid green' },
      ],
      terms: [{ id: 'term-1', term: 'LED', definition: 'Status indicator light' }],
      quantities: ['30 s'],
      warnings: [{ id: 'warn-1', text: 'Do not unplug during update.' }],
      edges: [{ id: 'edge-1', from: 'step-1', to: 'step-2', kind: 'sequence' }],
    },
    settings: overrides.settings ?? {
      format: 'flowchart',
      orientation: 'landscape',
      accent: '#315f54',
      pageSize: 'A4',
    },
  };
}

/**
 * In-memory IDBFactory shim with atomic transactions, versionchange rollback,
 * and configurable quota enforcement.
 */
function createFakeIndexedDB({ maxBytes = Infinity } = {}) {
  const databases = new Map();

  function cloneValue(val) {
    return structuredClone(val);
  }

  function makeQuotaError() {
    const err = new Error('QuotaExceededError: storage limit exceeded');
    err.name = 'QuotaExceededError';
    return err;
  }

  function computeBytes(stores) {
    let total = 0;
    for (const storeMap of stores.values()) {
      for (const rec of storeMap.values()) {
        total += JSON.stringify(rec).length;
      }
    }
    return total;
  }

  return {
    maxBytes,
    open(name, version = 1) {
      const req = {
        result: null,
        error: null,
        transaction: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };

      queueMicrotask(() => {
        let entry = databases.get(name);
        if (!entry) {
          entry = { version: 0, stores: new Map(), indexes: new Map() };
          databases.set(name, entry);
        }

        const oldVersion = entry.version;
        const snapshotStores = new Map(
          Array.from(entry.stores.entries(), ([k, m]) => [k, new Map(cloneValue(Array.from(m.entries())))]),
        );
        const snapshotIndexes = new Map(
          Array.from(entry.indexes.entries(), ([k, s]) => [k, new Set(s)]),
        );
        let aborted = false;

        const createDbHandle = (activeStores, activeIndexes, activeVersion) => ({
          get version() {
            return activeVersion;
          },
          objectStoreNames: {
            contains: (storeName) => activeStores.has(storeName),
          },
          onversionchange: null,
          close() {},
          createObjectStore(storeName) {
            if (!activeStores.has(storeName)) {
              activeStores.set(storeName, new Map());
              activeIndexes.set(storeName, new Set());
            }
            return {
              createIndex(idxName) {
                activeIndexes.get(storeName).add(idxName);
              },
            };
          },
          transaction(storeName, mode = 'readonly') {
            const txStores =
              mode === 'readwrite'
                ? new Map(
                    Array.from(activeStores.entries(), ([k, m]) => [
                      k,
                      new Map(cloneValue(Array.from(m.entries()))),
                    ]),
                  )
                : activeStores;
            let txAborted = false;
            let txFinished = false;
            let pendingOps = 0;
            let commitTimer = null;

            const scheduleCommitCheck = () => {
              if (commitTimer !== null) {
                clearTimeout(commitTimer);
                commitTimer = null;
              }
              if (pendingOps === 0 && !txAborted && !txFinished) {
                commitTimer = setTimeout(() => {
                  commitTimer = null;
                  if (pendingOps === 0 && !txAborted && !txFinished) {
                    txFinished = true;
                    if (mode === 'readwrite') {
                      for (const [k, v] of txStores.entries()) {
                        activeStores.set(k, v);
                      }
                    }
                    tx.oncomplete?.();
                  }
                }, 0);
              }
            };

            const tx = {
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
              abort() {
                if (txFinished || txAborted) return;
                txAborted = true;
                txFinished = true;
                if (commitTimer !== null) {
                  clearTimeout(commitTimer);
                  commitTimer = null;
                }
                queueMicrotask(() => tx.onabort?.());
              },
              objectStore(targetName) {
                const map = txStores.get(targetName);
                if (!map) {
                  throw new Error(`ObjectStore "${targetName}" not found`);
                }
                const runOp = (fn) => {
                  if (commitTimer !== null) {
                    clearTimeout(commitTimer);
                    commitTimer = null;
                  }
                  pendingOps += 1;
                  const opReq = { result: undefined, error: null, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    if (txAborted || txFinished) {
                      pendingOps -= 1;
                      return;
                    }
                    try {
                      opReq.result = fn();
                      if (mode === 'readwrite' && computeBytes(txStores) > maxBytes) {
                        throw makeQuotaError();
                      }
                      opReq.onsuccess?.();
                    } catch (err) {
                      opReq.error = err;
                      tx.error = err;
                      opReq.onerror?.();
                      tx.abort();
                      pendingOps -= 1;
                      return;
                    }
                    pendingOps -= 1;
                    scheduleCommitCheck();
                  });
                  return opReq;
                };

                return {
                  getAll: () => runOp(() => Array.from(map.values()).map(cloneValue)),
                  get: (key) => runOp(() => (map.has(key) ? cloneValue(map.get(key)) : undefined)),
                  put: (val) =>
                    runOp(() => {
                      map.set(val.id, cloneValue(val));
                      return val.id;
                    }),
                  delete: (key) =>
                    runOp(() => {
                      map.delete(key);
                    }),
                  clear: () =>
                    runOp(() => {
                      map.clear();
                    }),
                };
              },
            };
            return tx;
          },
        });

        if (version > oldVersion) {
          const upgradeStores = new Map(
            Array.from(snapshotStores.entries(), ([k, m]) => [k, new Map(cloneValue(Array.from(m.entries())))]),
          );
          const upgradeIndexes = new Map(
            Array.from(snapshotIndexes.entries(), ([k, s]) => [k, new Set(s)]),
          );
          const dbHandle = createDbHandle(upgradeStores, upgradeIndexes, version);
          const upgradeTx = {
            abort() {
              aborted = true;
            },
          };
          req.result = dbHandle;
          req.transaction = upgradeTx;
          req.onupgradeneeded?.({ oldVersion, newVersion: version });
          if (aborted) {
            entry.stores = snapshotStores;
            entry.indexes = snapshotIndexes;
            entry.version = oldVersion;
            req.error = new Error('Migration aborted');
            req.onerror?.();
            return;
          }
          entry.stores = upgradeStores;
          entry.indexes = upgradeIndexes;
          entry.version = version;
        }

        req.result = createDbHandle(entry.stores, entry.indexes, entry.version);
        req.onsuccess?.();
      });

      return req;
    },
  };
}

/**
 * In-memory Tauri SQLite command simulator with atomic transactions and quota limits.
 */
function createFakeSqliteBackend({ maxBytes = Infinity } = {}) {
  const records = new Map();
  let schemaVersion = 1;

  function totalBytes(map) {
    let sum = 0;
    for (const r of map.values()) sum += JSON.stringify(r).length;
    return sum;
  }

  const invoke = async (cmd, args = {}) => {
    switch (cmd) {
      case 'storage_health':
        return { schemaVersion, healthy: true, lastError: null };
      case 'storage_list':
        return Array.from(records.values()).map((r) => structuredClone(r));
      case 'storage_get':
        return records.has(args.id) ? structuredClone(records.get(args.id)) : null;
      case 'storage_upsert': {
        const next = new Map(records);
        next.set(args.record.id, structuredClone(args.record));
        if (totalBytes(next) > maxBytes) {
          throw { code: 'QUOTA_EXCEEDED', message: 'SQLITE_FULL: quota exceeded' };
        }
        records.set(args.record.id, structuredClone(args.record));
        return undefined;
      }
      case 'storage_remove':
        return records.delete(args.id);
      case 'storage_export_bundle':
        return {
          schemaVersion: 1,
          appId: 'technical-visual-explainer',
          exportedAt: new Date().toISOString(),
          records: Array.from(records.values()).map((r) => structuredClone(r)),
        };
      case 'storage_import_bundle': {
        const { bundle, mode } = args;
        const tx = mode === 'replace' ? new Map() : new Map(records);
        let count = 0;
        for (const rec of bundle.records) {
          const prev = tx.get(rec.id);
          if (mode === 'replace' || !prev || rec.updatedAt >= prev.updatedAt) {
            tx.set(rec.id, structuredClone(rec));
            count += 1;
          }
        }
        if (totalBytes(tx) > maxBytes) {
          throw { code: 'QUOTA_EXCEEDED', message: 'SQLITE_FULL: quota exceeded during import' };
        }
        records.clear();
        for (const [k, v] of tx.entries()) records.set(k, v);
        return count;
      }
      default:
        throw new Error(`Unknown command: ${cmd}`);
    }
  };

  return { invoke, records };
}

function runSharedStorageContractTests(backendName, createHarness) {
  test(`${backendName}: CRUD, sorting, and relaunch restoration`, async () => {
    const harness = createHarness();
    const adapter = harness.openAdapter();

    const p1 = makeProject('p1', 'Router Setup', '2026-12-27T10:00:00.000Z');
    const p2 = makeProject('p2', 'Lab Safety', '2026-12-27T11:00:00.000Z', {
      settings: {
        format: 'cheat-sheet',
        orientation: 'portrait',
        accent: '#c37539',
        pageSize: 'Letter',
      },
    });

    await adapter.upsert(p1);
    await adapter.upsert(p2);

    const listed = await adapter.list();
    assert.equal(listed.length, 2);
    assert.equal(listed[0].id, 'p2');
    assert.equal(listed[1].id, 'p1');

    // Simulate relaunch with a fresh adapter instance
    await adapter.close?.();
    const relaunched = harness.openAdapter();
    const restoredP2 = await relaunched.get('p2');
    assert.ok(restoredP2);
    assert.equal(restoredP2.source.text, p2.source.text);
    assert.deepEqual(restoredP2.outline, p2.outline);
    assert.deepEqual(restoredP2.settings, p2.settings);

    await relaunched.remove('p1');
    assert.equal(await relaunched.get('p1'), null);
    assert.equal((await relaunched.list()).length, 1);
  });

  test(`${backendName}: subscriptions notify on upsert, remove, and importBundle`, async () => {
    const harness = createHarness();
    const adapter = harness.openAdapter();

    const events = [];
    const unsubscribe = adapter.subscribe((items) => {
      events.push(items.map((i) => i.id));
    });

    await adapter.upsert(makeProject('p1', 'One', '2026-12-27T10:00:00.000Z'));
    await adapter.upsert(makeProject('p2', 'Two', '2026-12-27T11:00:00.000Z'));
    await adapter.remove('p1');

    assert.equal(events.length, 3);
    assert.deepEqual(events[0], ['p1']);
    assert.deepEqual(events[1], ['p2', 'p1']);
    assert.deepEqual(events[2], ['p2']);

    unsubscribe();
    await adapter.upsert(makeProject('p3', 'Three', '2026-12-27T12:00:00.000Z'));
    assert.equal(events.length, 3);
  });

  test(`${backendName}: portable bundle export and import (merge and replace)`, async () => {
    const harnessA = createHarness();
    const adapterA = harnessA.openAdapter();
    await adapterA.upsert(makeProject('p1', 'Newer P1', '2026-12-27T12:00:00.000Z'));
    await adapterA.upsert(makeProject('p2', 'P2', '2026-12-27T11:00:00.000Z'));
    const bundleBytes = await adapterA.exportBundle();

    const harnessB = createHarness();
    const adapterB = harnessB.openAdapter();
    await adapterB.upsert(makeProject('p1', 'Older P1', '2026-12-27T09:00:00.000Z'));
    await adapterB.upsert(makeProject('p3', 'Local Only', '2026-12-27T08:00:00.000Z'));

    // Merge keeps p3 and updates p1 to newer
    await adapterB.importBundle(bundleBytes, 'merge');
    const merged = await adapterB.list();
    assert.equal(merged.length, 3);
    assert.equal((await adapterB.get('p1'))?.title, 'Newer P1');
    assert.ok(await adapterB.get('p3'));

    // Replace removes p3
    await adapterB.importBundle(bundleBytes, 'replace');
    const replaced = await adapterB.list();
    assert.equal(replaced.length, 2);
    assert.equal(await adapterB.get('p3'), null);
  });

  test(`${backendName}: invalid imports preserve prior records even in replace mode`, async () => {
    const harness = createHarness();
    const adapter = harness.openAdapter();
    await adapter.upsert(makeProject('p1', 'Preserved', '2026-12-27T10:00:00.000Z'));

    const invalidPayloads = [
      new Uint8Array(),
      new TextEncoder().encode('{not-json'),
      new TextEncoder().encode(
        JSON.stringify({
          schemaVersion: 99,
          appId: 'technical-visual-explainer',
          exportedAt: '2026-12-27T12:00:00.000Z',
          records: [],
        }),
      ),
      new TextEncoder().encode(
        JSON.stringify({
          schemaVersion: 1,
          appId: 'technical-visual-explainer',
          exportedAt: '2026-12-27T12:00:00.000Z',
          records: [{ id: 'x', updatedAt: '2026-12-27T12:00:00.000Z', data: { id: 'mismatch' } }],
        }),
      ),
    ];

    for (const bad of invalidPayloads) {
      await assert.rejects(
        () => adapter.importBundle(bad, 'replace'),
        (err) => err instanceof StorageError && err.code === 'INVALID_BUNDLE',
      );
      const list = await adapter.list();
      assert.equal(list.length, 1);
      assert.equal(list[0].id, 'p1');
    }
  });

  test(`${backendName}: quota limits on upsert and import preserve prior records`, async () => {
    const harness = createHarness({ maxBytes: 1500 });
    const adapter = harness.openAdapter();
    const p1 = makeProject('p1', 'Small Guide', '2026-12-27T10:00:00.000Z');
    await adapter.upsert(p1);

    const tooBig = makeProject('p2', 'X'.repeat(2000), '2026-12-27T11:00:00.000Z');
    await assert.rejects(
      () => adapter.upsert(tooBig),
      (err) => err instanceof StorageError && err.code === 'QUOTA_EXCEEDED',
    );
    assert.equal((await adapter.list()).length, 1);
    assert.equal((await adapter.get('p1'))?.title, 'Small Guide');

    // Bundle import exceeding quota in replace mode must also preserve p1!
    const bigBundle = new TextEncoder().encode(
      JSON.stringify({
        schemaVersion: 1,
        appId: 'technical-visual-explainer',
        exportedAt: '2026-12-27T12:00:00.000Z',
        records: [{ id: tooBig.id, updatedAt: tooBig.updatedAt, data: tooBig }],
      }),
    );
    await assert.rejects(
      () => adapter.importBundle(bigBundle, 'replace'),
      (err) => err instanceof StorageError && err.code === 'QUOTA_EXCEEDED',
    );
    assert.equal((await adapter.list()).length, 1);
    assert.equal((await adapter.get('p1'))?.id, 'p1');
  });
}

runSharedStorageContractTests('IndexedDbStorageAdapter', ({ maxBytes = Infinity } = {}) => {
  const fakeIdb = createFakeIndexedDB({ maxBytes });
  return {
    openAdapter: () =>
      new IndexedDbStorageAdapter({
        indexedDB: fakeIdb,
        dbName: 'test-db',
        storeName: DEFAULT_IDB_STORE,
      }),
  };
});

runSharedStorageContractTests('SqliteTauriStorageAdapter', ({ maxBytes = Infinity } = {}) => {
  const fakeSqlite = createFakeSqliteBackend({ maxBytes });
  return {
    openAdapter: () => new SqliteTauriStorageAdapter({ invoke: fakeSqlite.invoke }),
  };
});

test('IndexedDbStorageAdapter: migration failure rolls back and preserves prior records', async () => {
  const fakeIdb = createFakeIndexedDB();
  const v1 = new IndexedDbStorageAdapter({ indexedDB: fakeIdb, dbName: 'mig-db', schemaVersion: 1 });
  await v1.upsert(makeProject('p1', 'Before Migration', '2026-12-27T10:00:00.000Z'));
  await v1.close();

  const v2 = new IndexedDbStorageAdapter({
    indexedDB: fakeIdb,
    dbName: 'mig-db',
    schemaVersion: 2,
    migrations: [
      ...DEFAULT_IDB_MIGRATIONS,
      {
        version: 2,
        description: 'Failing migration',
        migrate() {
          throw new Error('Disk corruption during v2 upgrade');
        },
      },
    ],
  });

  await assert.rejects(
    () => v2.list(),
    (err) => err instanceof StorageError && err.code === 'MIGRATION_FAILED',
  );

  // Reopen at v1: prior records are completely intact
  const v1Reopened = new IndexedDbStorageAdapter({
    indexedDB: fakeIdb,
    dbName: 'mig-db',
    schemaVersion: 1,
  });
  const items = await v1Reopened.list();
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Before Migration');
});

test('Runtime boundary and factory tier guards work without Tauri global', async () => {
  const adapter = createProjectStorageAdapter({
    indexedDb: { indexedDB: createFakeIndexedDB() },
  });
  assert.equal(adapter.tier, 'browser-local');

  const unguardedSqlite = new SqliteTauriStorageAdapter();
  await assert.rejects(
    () => unguardedSqlite.list(),
    (err) => err instanceof StorageError && err.code === 'BACKEND_UNAVAILABLE',
  );

  assert.throws(
    () => createStorageAdapter({ tier: 3, url: 'https://example.invalid' }),
    (err) => err instanceof StorageError && err.code === 'BACKEND_UNAVAILABLE',
  );
  assert.throws(
    () => createStorageAdapter({ tier: 4, url: 'https://example.invalid' }),
    (err) => err instanceof StorageError && err.code === 'BACKEND_UNAVAILABLE',
  );
});
