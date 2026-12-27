import assert from 'node:assert/strict';
import test from 'node:test';
import { Tier2ReplicationAdapter } from '../replication/tier2-adapter.ts';
import { SimulatedPeerMesh } from '../replication/simulated-transport.ts';
import {
  ShortCodeVerifier,
  decodeInviteUri,
  encodeInviteUri,
  generateFingerprint,
  generateShortCode,
  isInviteExpired,
} from './invite-codec.ts';
import { PairingManager } from './pairing-manager.ts';

function createMemoryStorage() {
  let items = [];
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
    },
    async remove(id) {
      items = items.filter((p) => p.id !== id);
    },
    subscribe() {
      return () => {};
    },
    async exportBundle() {
      return new Uint8Array();
    },
    async importBundle() {},
  };
}

test('invite URI roundtrip and expiration check', () => {
  const ticket = {
    inviteId: 'inv-1',
    peerId: 'peer-1',
    peerName: 'Alex Phone',
    fingerprint: generateFingerprint(),
    shortCode: generateShortCode(),
    endpoint: '192.168.1.24:7443',
    createdAt: '2026-12-27T10:00:00.000Z',
    expiresAt: '2026-12-27T10:10:00.000Z',
  };

  const uri = encodeInviteUri(ticket);
  assert.ok(uri.startsWith('tve-pair://invite?'));
  const decoded = decodeInviteUri(uri);
  assert.deepEqual(decoded, ticket);

  assert.equal(isInviteExpired(decoded, Date.parse('2026-12-27T10:05:00.000Z')), false);
  assert.equal(isInviteExpired(decoded, Date.parse('2026-12-27T10:11:00.000Z')), true);
});

test('short code verifier enforces attempt limits and expiry', () => {
  const verifier = new ShortCodeVerifier('ABC-DEF', '2026-12-27T10:10:00.000Z', 3);
  const t0 = Date.parse('2026-12-27T10:01:00.000Z');

  assert.deepEqual(verifier.verify('wrong1', t0), {
    ok: false,
    locked: false,
    remainingAttempts: 2,
    reason: 'mismatch',
  });
  assert.deepEqual(verifier.verify('wrong2', t0), {
    ok: false,
    locked: false,
    remainingAttempts: 1,
    reason: 'mismatch',
  });
  assert.deepEqual(verifier.verify('wrong3', t0), {
    ok: false,
    locked: true,
    remainingAttempts: 0,
    reason: 'locked',
  });
  // Locked even if the right code is later provided
  assert.equal(verifier.verify('abcdef', t0).ok, false);
  assert.equal(verifier.verify('abcdef', t0).reason, 'locked');
});

test('pairing manager approves invite with short code, updates scope, and unpairs cleanly', async () => {
  const mesh = new SimulatedPeerMesh();
  const tA = mesh.register('peer-a');
  const tB = mesh.register('peer-b');

  const adapterA = new Tier2ReplicationAdapter({ inner: createMemoryStorage(), transport: tA, localPeerId: 'peer-a' });
  const adapterB = new Tier2ReplicationAdapter({ inner: createMemoryStorage(), transport: tB, localPeerId: 'peer-b' });

  const mgrA = new PairingManager({
    adapter: adapterA,
    transport: tA,
    localIdentity: { peerId: 'peer-a', displayName: 'Device A', fingerprint: 'AAAA-BBBB-CCCC-DDDD' },
  });
  const mgrB = new PairingManager({
    adapter: adapterB,
    transport: tB,
    localIdentity: { peerId: 'peer-b', displayName: 'Device B', fingerprint: '1111-2222-3333-4444' },
  });

  const { ticket, uri } = await mgrA.createInvitation({ endpoint: '192.168.1.10:8443' });
  const pending = mgrB.prepareIncomingInvite(uri);

  await assert.rejects(
    () => mgrB.approvePairing(pending, { kind: 'project', projectId: 'p1', includeSource: false }, 'BAD-COD'),
    /Short code does not match/,
  );

  const grant = await mgrB.approvePairing(
    pending,
    { kind: 'project', projectId: 'p1', includeSource: false },
    ticket.shortCode,
  );
  assert.equal(grant.peerId, 'peer-a');
  assert.equal(grant.scope.kind, 'project');
  assert.equal(grant.scope.includeSource, false);

  const updated = await mgrB.updateScope('peer-a', { kind: 'library', includeSource: true });
  assert.equal(updated?.scope.kind, 'library');
  assert.equal(updated?.scope.includeSource, true);

  const receipt = await mgrB.unpair('peer-a');
  assert.match(receipt.disclosure, /received on the other device remain there/i);
  assert.equal(mgrB.listPairedPeers().length, 0);

  adapterA.dispose();
  adapterB.dispose();
});
