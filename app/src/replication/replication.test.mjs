import assert from 'node:assert/strict';
import test from 'node:test';
import { Tier2ReplicationAdapter } from './tier2-adapter.ts';
import { SimulatedPeerMesh } from './simulated-transport.ts';
import { validateIncomingMessage } from './validation.ts';

function createMemoryStorage(initial = []) {
  let items = [...initial];
  const listeners = new Set();
  return {
    tier: 'browser-local',
    async list() {
      return [...items];
    },
    async get(id) {
      return items.find((p) => p.id === id) ?? null;
    },
    async upsert(value) {
      items = [...items.filter((p) => p.id !== value.id), value];
      for (const fn of listeners) fn([...items]);
    },
    async remove(id) {
      items = items.filter((p) => p.id !== id);
      for (const fn of listeners) fn([...items]);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async exportBundle() {
      return new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, items }));
    },
    async importBundle(data, mode) {
      const parsed = JSON.parse(new TextDecoder().decode(data));
      items = mode === 'replace' ? parsed.items : [...items, ...parsed.items];
    },
  };
}

function makeProject(id, title, sourceText = 'Secret source manual text', updatedAt = '2026-12-27T10:00:00.000Z') {
  return {
    schemaVersion: 1,
    id,
    revision: 1,
    title,
    source: {
      text: sourceText,
      kind: 'plain-text',
      pageOffsets: [0],
    },
    outline: {
      title,
      sections: [{ id: 'sec-1', heading: 'Basics', stepIds: ['step-1'] }],
      steps: [{ id: 'step-1', title: 'Plug in power', caption: 'Use 12V adapter.' }],
      terms: [],
      quantities: ['12V'],
      warnings: [{ id: 'warn-1', text: 'Do not cover vents.' }],
      edges: [],
    },
    settings: {
      format: 'steps',
      orientation: 'portrait',
      accent: '#1d4ed8',
      pageSize: 'A4',
    },
    updatedAt,
  };
}

function makeGrant(peerId, scope, peerName = peerId) {
  return {
    peerId,
    peerName,
    fingerprint: `FP-${peerId}`,
    scope,
    grantedAt: '2026-12-27T09:00:00.000Z',
    updatedAt: '2026-12-27T09:00:00.000Z',
    active: true,
  };
}

test('approved project arrives without source text and reopens offline; unselected records stay private', async () => {
  const mesh = new SimulatedPeerMesh();
  const tA = mesh.register('peer-a');
  const tB = mesh.register('peer-b');
  mesh.connect('peer-a', 'peer-b');

  const storeA = createMemoryStorage();
  const storeB = createMemoryStorage();

  const adapterA = new Tier2ReplicationAdapter({ inner: storeA, transport: tA, localPeerId: 'peer-a' });
  const adapterB = new Tier2ReplicationAdapter({ inner: storeB, transport: tB, localPeerId: 'peer-b' });

  await adapterA.setGrant(makeGrant('peer-b', { kind: 'project', projectId: 'proj-shared', includeSource: false }));
  await adapterB.setGrant(makeGrant('peer-a', { kind: 'project', projectId: 'proj-shared', includeSource: false }));

  await adapterA.upsert(makeProject('proj-shared', 'Router Setup', 'Confidential router notes'));
  await adapterA.upsert(makeProject('proj-private', 'Private Exam Notes', 'Top secret'));

  // Disconnect to simulate going completely offline
  mesh.disconnect('peer-a', 'peer-b');

  const reopened = await adapterB.get('proj-shared');
  assert.ok(reopened, 'Approved project should be persisted locally on peer B');
  assert.equal(reopened.title, 'Router Setup');
  assert.equal(reopened.source.text, '', 'Source text must be omitted when includeSource is false');
  assert.equal(reopened.outline.steps.length, 1, 'Explainer outline remains intact for source-free reopen');

  const privateOnB = await adapterB.get('proj-private');
  assert.equal(privateOnB, null, 'Unselected project must stay private');

  adapterA.dispose();
  adapterB.dispose();
});

test('reconnect converges after concurrent edits without silent loss', async () => {
  const mesh = new SimulatedPeerMesh();
  const tA = mesh.register('peer-a');
  const tB = mesh.register('peer-b');
  mesh.connect('peer-a', 'peer-b');

  let clock = 1000;
  const adapterA = new Tier2ReplicationAdapter({
    inner: createMemoryStorage(),
    transport: tA,
    localPeerId: 'peer-a',
    baseRetryMs: 10,
    now: () => clock,
  });
  const adapterB = new Tier2ReplicationAdapter({
    inner: createMemoryStorage(),
    transport: tB,
    localPeerId: 'peer-b',
    baseRetryMs: 10,
    now: () => clock,
  });

  await adapterA.setGrant(makeGrant('peer-b', { kind: 'library', includeSource: true }, 'Device B'));
  await adapterB.setGrant(makeGrant('peer-a', { kind: 'library', includeSource: true }, 'Device A'));

  // Initial shared project
  await adapterA.upsert(makeProject('proj-1', 'Initial Title', 'src', '2026-12-27T10:00:00.000Z'));

  // Partition! Both devices edit offline concurrently
  mesh.disconnect('peer-a', 'peer-b');
  clock += 500;
  await adapterA.upsert(makeProject('proj-1', 'Title from A', 'src', '2026-12-27T10:01:00.000Z'));
  await adapterB.upsert(makeProject('proj-1', 'Title from B', 'src', '2026-12-27T10:02:00.000Z'));

  // Reconnect and flush retries
  mesh.connect('peer-a', 'peer-b');
  clock += 1000;
  await adapterA.flushRetries(clock);
  await adapterB.flushRetries(clock);
  await new Promise((resolve) => setTimeout(resolve, 10));

  const primaryA = await adapterA.get('proj-1');
  const primaryB = await adapterB.get('proj-1');
  assert.equal(primaryA?.title, 'Title from B', 'Both peers must converge to the same primary record');
  assert.equal(primaryB?.title, 'Title from B', 'Both peers must converge to the same primary record');

  // Verify zero silent loss: the concurrent edit from A is preserved as a labeled conflict copy
  const allOnA = await adapterA.list();
  const allOnB = await adapterB.list();
  assert.ok(allOnA.some((p) => p.id.includes('--conflict-') && p.title.includes('Title from A')));
  assert.ok(allOnB.some((p) => p.id.includes('--conflict-') && p.title.includes('Title from A')));
  assert.equal(adapterA.getPendingQueue().length, 0, 'ACKs should clear pending queue');
  assert.equal(adapterB.getPendingQueue().length, 0, 'ACKs should clear pending queue');

  adapterA.dispose();
  adapterB.dispose();
});

test('duplicate deliveries are idempotent and still acknowledged', async () => {
  const mesh = new SimulatedPeerMesh();
  const tA = mesh.register('peer-a');
  const tB = mesh.register('peer-b');
  mesh.connect('peer-a', 'peer-b');

  const adapterA = new Tier2ReplicationAdapter({ inner: createMemoryStorage(), transport: tA, localPeerId: 'peer-a' });
  const adapterB = new Tier2ReplicationAdapter({ inner: createMemoryStorage(), transport: tB, localPeerId: 'peer-b' });

  await adapterA.setGrant(makeGrant('peer-b', { kind: 'library', includeSource: false }));
  await adapterB.setGrant(makeGrant('peer-a', { kind: 'library', includeSource: false }));

  mesh.duplicateNextDeliveries = 3; // Deliver 4 total copies of the same op
  await adapterA.upsert(makeProject('proj-dup', 'Duplicate Safe'));
  await new Promise((resolve) => setTimeout(resolve, 10));

  const listB = await adapterB.list();
  assert.equal(listB.length, 1);
  assert.equal(adapterA.getPendingQueue().length, 0);

  adapterA.dispose();
  adapterB.dispose();
});

test('scope changes and immediate unpair revoke access and clear queued sends', async () => {
  const mesh = new SimulatedPeerMesh();
  const tA = mesh.register('peer-a');
  const tB = mesh.register('peer-b');
  mesh.connect('peer-a', 'peer-b');

  const adapterA = new Tier2ReplicationAdapter({ inner: createMemoryStorage(), transport: tA, localPeerId: 'peer-a' });
  const adapterB = new Tier2ReplicationAdapter({ inner: createMemoryStorage(), transport: tB, localPeerId: 'peer-b' });

  await adapterA.setGrant(makeGrant('peer-b', { kind: 'project', projectId: 'p1', includeSource: false }));
  await adapterB.setGrant(makeGrant('peer-a', { kind: 'project', projectId: 'p1', includeSource: false }));

  await adapterA.upsert(makeProject('p1', 'Project One'));
  await adapterA.upsert(makeProject('p2', 'Project Two'));
  assert.equal(await adapterB.get('p2'), null, 'p2 should not sync before library grant');

  // Expand scope to library
  await adapterA.updateGrantScope('peer-b', { kind: 'library', includeSource: false });
  await adapterB.updateGrantScope('peer-a', { kind: 'library', includeSource: false });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(await adapterB.get('p2'), 'p2 should sync after scope expands to library');

  // Go offline, queue an edit, then immediately unpair
  mesh.disconnect('peer-a', 'peer-b');
  await adapterA.upsert(makeProject('p3', 'Queued Before Unpair'));
  assert.ok(adapterA.getPendingQueue().length > 0);

  await adapterA.unpairPeer('peer-b');
  assert.equal(adapterA.getPendingQueue().length, 0, 'Queued sends must be cleared immediately on unpair');
  assert.equal(adapterA.getGrant('peer-b'), undefined, 'Grant must be removed');

  // Even if link is restored, messages from unpaired peer B are rejected
  mesh.connect('peer-a', 'peer-b');
  await adapterB.upsert(makeProject('p4', 'Unauthorized From B'));
  assert.equal(await adapterA.get('p4'), null, 'Unpaired peer cannot write to A');

  adapterA.dispose();
  adapterB.dispose();
});

test('30 simulated participants converge on a shared library explainer', async () => {
  const mesh = new SimulatedPeerMesh();
  const count = 30;
  const adapters = [];

  for (let i = 0; i < count; i += 1) {
    const peerId = `peer-${i}`;
    const transport = mesh.register(peerId);
    const adapter = new Tier2ReplicationAdapter({
      inner: createMemoryStorage(),
      transport,
      localPeerId: peerId,
    });
    adapters.push({ peerId, adapter });
  }

  // Star topology hub (peer-0) connected to 29 participants (peers 1..29)
  const hub = adapters[0];
  for (let i = 1; i < count; i += 1) {
    const participant = adapters[i];
    mesh.connect(hub.peerId, participant.peerId);
    await hub.adapter.setGrant(makeGrant(participant.peerId, { kind: 'library', includeSource: false }));
    await participant.adapter.setGrant(makeGrant(hub.peerId, { kind: 'library', includeSource: false }));
  }

  await hub.adapter.upsert(makeProject('group-guide', 'Shared Flatmate Guide'));

  for (let i = 0; i < count; i += 1) {
    const rec = await adapters[i].adapter.get('group-guide');
    assert.ok(rec, `Participant ${i} should receive the shared guide`);
    assert.equal(rec.title, 'Shared Flatmate Guide');
    if (i > 0) {
      assert.equal(rec.source.text, '');
    }
    adapters[i].adapter.dispose();
  }
});

test('validation rejects oversized payloads and sender mismatches', () => {
  const grant = makeGrant('peer-b', { kind: 'library', includeSource: false });
  const oversized = validateIncomingMessage(
    'peer-b',
    {
      kind: 'op',
      opId: 'op-1',
      originPeerId: 'peer-b',
      senderPeerId: 'peer-b',
      recordId: 'p1',
      opKind: 'upsert',
      versionVector: { 'peer-b': 1 },
      timestamp: '2026-12-27T10:00:00.000Z',
      project: makeProject('p1', 'Huge', 'x'.repeat(5000)),
      includesSource: true,
      byteSize: 5000,
    },
    grant,
    512,
  );
  assert.equal(oversized.ok, false);
  assert.equal(oversized.reason, 'payload-too-large');

  const spoofed = validateIncomingMessage(
    'peer-b',
    {
      kind: 'op',
      opId: 'op-2',
      originPeerId: 'peer-c',
      senderPeerId: 'peer-c',
      recordId: 'p1',
      opKind: 'delete',
      versionVector: { 'peer-c': 1 },
      timestamp: '2026-12-27T10:00:00.000Z',
      includesSource: false,
      byteSize: 100,
    },
    grant,
  );
  assert.equal(spoofed.ok, false);
  assert.equal(spoofed.reason, 'sender-mismatch');
});
