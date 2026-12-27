import assert from 'node:assert/strict';
import test from 'node:test';
import { StorageError } from '../storage/types.ts';
import { LibraryController, filterAndSortProjects } from './library-controller.ts';

function createMemoryPrefs() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}

function createMemoryAdapter(initial = [], { failOnUpsert = null } = {}) {
  let items = [...initial];
  const listeners = new Set();
  return {
    tier: 'browser-local',
    async list() {
      return [...items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    async get(id) {
      return items.find((p) => p.id === id) ?? null;
    },
    async upsert(value) {
      if (failOnUpsert) throw failOnUpsert();
      items = [...items.filter((p) => p.id !== value.id), value];
      const sorted = await this.list();
      for (const fn of listeners) fn(sorted);
    },
    async remove(id) {
      items = items.filter((p) => p.id !== id);
      const sorted = await this.list();
      for (const fn of listeners) fn(sorted);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async exportBundle() {
      return new TextEncoder().encode(
        JSON.stringify({
          schemaVersion: 1,
          appId: 'technical-visual-explainer',
          exportedAt: new Date().toISOString(),
          records: items.map((p) => ({ id: p.id, updatedAt: p.updatedAt, data: p })),
        }),
      );
    },
    async importBundle(bytes, mode) {
      const parsed = JSON.parse(new TextDecoder().decode(bytes));
      if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.records)) {
        throw new StorageError('INVALID_BUNDLE', 'Invalid bundle');
      }
      const incoming = parsed.records.map((r) => r.data);
      items =
        mode === 'replace'
          ? incoming
          : [...items.filter((i) => !incoming.some((n) => n.id === i.id)), ...incoming];
      const sorted = await this.list();
      for (const fn of listeners) fn(sorted);
    },
  };
}

function makeProject(id, title, updatedAt, format = 'flowchart') {
  return {
    schemaVersion: 1,
    id,
    revision: 1,
    title,
    updatedAt,
    source: {
      text: `Instructions for ${title}`,
      kind: 'plain-text',
      pageOffsets: [0],
    },
    outline: {
      title,
      sections: [],
      steps: [{ id: 's1', title: 'Step 1', caption: 'Do step 1' }],
      terms: [{ id: 't1', term: 'MTU', definition: 'Maximum transmission unit' }],
      quantities: ['1500 B'],
      warnings: [],
      edges: [],
    },
    settings: {
      format,
      orientation: 'portrait',
      accent: '#315f54',
      pageSize: 'A4',
    },
  };
}

test('LibraryController restores active project, source, outline, and styling on relaunch', async () => {
  const prefs = createMemoryPrefs();
  const p1 = makeProject('p1', 'Router Setup', '2026-12-27T10:00:00.000Z', 'flowchart');
  const p2 = makeProject('p2', 'Circuit Cheat Sheet', '2026-12-27T11:00:00.000Z', 'cheat-sheet');
  const adapter = createMemoryAdapter([p1, p2]);

  const firstLaunch = new LibraryController({ adapter, preferences: prefs });
  await firstLaunch.open('p1');
  firstLaunch.destroy();

  const relaunch = new LibraryController({ adapter, preferences: prefs });
  const restored = await relaunch.restoreOnLaunch();
  assert.equal(restored.error, null);
  assert.equal(restored.projects.length, 2);
  assert.equal(restored.activeProject?.id, 'p1');
  assert.equal(restored.activeProject?.source.text, 'Instructions for Router Setup');
  assert.equal(restored.activeProject?.settings.format, 'flowchart');
  relaunch.destroy();
});

test('LibraryController preserves unsaved work and exports portable backup on quota error', async () => {
  const prefs = createMemoryPrefs();
  const existing = makeProject('p1', 'Existing Guide', '2026-12-27T10:00:00.000Z');
  const adapter = createMemoryAdapter([existing], {
    failOnUpsert: () => new StorageError('QUOTA_EXCEEDED', 'Quota exceeded'),
  });

  const controller = new LibraryController({ adapter, preferences: prefs });
  await controller.restoreOnLaunch();

  const unsaved = makeProject('p2', 'Unsaved Draft', '2026-12-27T12:00:00.000Z');
  await assert.rejects(
    () => controller.save(unsaved),
    (err) => err instanceof StorageError && err.code === 'QUOTA_EXCEEDED',
  );

  const state = controller.getState();
  assert.equal(state.storageError?.code, 'QUOTA_EXCEEDED');
  assert.equal(state.unsavedProjectIds.has('p2'), true);
  assert.equal(state.projects.length, 2);

  // Portable backup includes both existing and unsaved in-memory project
  const backupBytes = await controller.exportBackupBytes();
  const backup = JSON.parse(new TextDecoder().decode(backupBytes));
  assert.equal(backup.schemaVersion, 1);
  assert.equal(backup.records.length, 2);
  assert.ok(backup.records.some((r) => r.id === 'p2'));
  controller.destroy();
});

test('LibraryController preserves prior records on invalid backup import', async () => {
  const existing = makeProject('p1', 'Keep Intact', '2026-12-27T10:00:00.000Z');
  const adapter = createMemoryAdapter([existing]);
  const controller = new LibraryController({ adapter, preferences: createMemoryPrefs() });
  await controller.restoreOnLaunch();

  await assert.rejects(
    () => controller.importBackupBytes(new TextEncoder().encode('{"bad":true}'), 'replace'),
    (err) => err instanceof StorageError && err.code === 'INVALID_BUNDLE',
  );

  assert.equal(controller.getState().projects.length, 1);
  assert.equal(controller.getState().projects[0].id, 'p1');
  assert.equal(controller.getState().storageError?.code, 'INVALID_BUNDLE');
  controller.destroy();
});

test('filterAndSortProjects filters by query/format and sorts reliably', () => {
  const projects = [
    makeProject('p1', 'Zebra Guide', '2026-12-27T10:00:00.000Z', 'flowchart'),
    makeProject('p2', 'Alpha Cheat Sheet', '2026-12-27T11:00:00.000Z', 'cheat-sheet'),
  ];

  assert.equal(filterAndSortProjects(projects, { format: 'cheat-sheet' }).length, 1);
  assert.equal(filterAndSortProjects(projects, { query: 'transmission unit' }).length, 2);
  assert.equal(filterAndSortProjects(projects, { query: 'alpha' })[0].id, 'p2');
  assert.equal(filterAndSortProjects(projects, {}, 'title-asc')[0].id, 'p2');
});
