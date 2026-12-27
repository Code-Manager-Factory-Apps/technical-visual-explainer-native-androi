import type {
  InviteTicket,
  PeerGrant,
  PeerId,
  PeerIdentity,
  PeerTransport,
  ShareScope,
} from '../replication/types.ts';
import type { Tier2ReplicationAdapter } from '../replication/tier2-adapter.ts';
import { isTauriRuntime } from '../runtime/native-gate.ts';
import {
  DEFAULT_INVITE_TTL_MS,
  ShortCodeVerifier,
  decodeInviteUri,
  encodeInviteUri,
  generateFingerprint,
  generatePeerId,
  generateShortCode,
  isInviteExpired,
} from './invite-codec.ts';

const TRUST_STORAGE_KEY = 'technical-visual-explainer.trusted-peers.v1';
const IDENTITY_STORAGE_KEY = 'technical-visual-explainer.peer-identity.v1';

export interface PendingPairingApproval {
  readonly ticket: InviteTicket;
  readonly requiresShortCode: boolean;
  readonly verifier?: ShortCodeVerifier;
  readonly receivedAt: string;
}

export interface UnpairReceipt {
  readonly peerId: PeerId;
  readonly peerName: string;
  readonly unpairedAt: string;
  readonly disclosure: string;
}

export interface PairingManagerOptions {
  readonly adapter: Tier2ReplicationAdapter;
  readonly transport: PeerTransport;
  readonly localIdentity?: PeerIdentity;
  readonly now?: () => number;
}

export function loadOrCreateLocalIdentity(displayName = 'This Device'): PeerIdentity {
  try {
    const raw = globalThis.localStorage?.getItem(IDENTITY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PeerIdentity>;
      if (parsed.peerId && parsed.displayName && parsed.fingerprint) {
        return {
          peerId: parsed.peerId,
          displayName: parsed.displayName,
          fingerprint: parsed.fingerprint,
        };
      }
    }
  } catch {
    // Ignore storage read errors
  }

  const created: PeerIdentity = {
    peerId: generatePeerId(),
    displayName,
    fingerprint: generateFingerprint(),
  };

  try {
    globalThis.localStorage?.setItem(IDENTITY_STORAGE_KEY, JSON.stringify(created));
  } catch {
    // Ignore storage write errors
  }

  return created;
}

export class PairingManager {
  readonly localIdentity: PeerIdentity;
  private readonly adapter: Tier2ReplicationAdapter;
  private readonly transport: PeerTransport;
  private readonly now: () => number;
  private readonly activeInvites = new Map<string, InviteTicket>();
  private readonly listeners = new Set<() => void>();

  constructor(options: PairingManagerOptions) {
    this.adapter = options.adapter;
    this.transport = options.transport;
    this.localIdentity = options.localIdentity ?? loadOrCreateLocalIdentity();
    this.now = options.now ?? (() => Date.now());
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  async createInvitation(options?: {
    endpoint?: string;
    ttlMs?: number;
  }): Promise<{ ticket: InviteTicket; uri: string }> {
    const shortCode = generateShortCode();
    const ticket = await this.transport.invite(this.localIdentity, {
      endpoint: options?.endpoint,
      shortCode,
      ttlMs: options?.ttlMs ?? DEFAULT_INVITE_TTL_MS,
    });
    this.activeInvites.set(ticket.inviteId, ticket);
    this.notify();
    return { ticket, uri: encodeInviteUri(ticket) };
  }

  prepareIncomingInvite(uriOrJson: string): PendingPairingApproval {
    const ticket = decodeInviteUri(uriOrJson);
    if (isInviteExpired(ticket, this.now())) {
      throw new Error('This invitation has expired. Ask the other device to generate a new invite.');
    }
    if (ticket.peerId === this.localIdentity.peerId) {
      throw new Error('Cannot pair a device with itself.');
    }

    return {
      ticket,
      requiresShortCode: Boolean(ticket.shortCode),
      verifier: ticket.shortCode ? new ShortCodeVerifier(ticket.shortCode, ticket.expiresAt) : undefined,
      receivedAt: new Date(this.now()).toISOString(),
    };
  }

  async approvePairing(
    pending: PendingPairingApproval,
    scope: ShareScope,
    enteredShortCode?: string,
  ): Promise<PeerGrant> {
    if (isInviteExpired(pending.ticket, this.now())) {
      throw new Error('Invitation expired before approval.');
    }

    if (pending.verifier) {
      const check = pending.verifier.verify(enteredShortCode ?? '', this.now());
      if (!check.ok) {
        if (check.reason === 'expired') {
          throw new Error('Short code expired. Generate a new invitation.');
        }
        if (check.reason === 'locked') {
          throw new Error('Too many failed code attempts. Invitation locked.');
        }
        throw new Error(`Short code does not match (${check.remainingAttempts} attempts left).`);
      }
    }

    await this.transport.accept(pending.ticket, this.localIdentity);

    const timestamp = new Date(this.now()).toISOString();
    const grant: PeerGrant = {
      peerId: pending.ticket.peerId,
      peerName: pending.ticket.peerName,
      fingerprint: pending.ticket.fingerprint,
      scope,
      grantedAt: timestamp,
      updatedAt: timestamp,
      active: true,
    };

    await this.persistTrust(grant);
    await this.adapter.setGrant(grant);
    this.notify();
    return grant;
  }

  async updateScope(peerId: PeerId, scope: ShareScope): Promise<PeerGrant | null> {
    const updated = await this.adapter.updateGrantScope(peerId, scope);
    if (updated) {
      await this.persistTrust(updated);
      this.notify();
    }
    return updated;
  }

  async unpair(peerId: PeerId): Promise<UnpairReceipt> {
    const existing = this.adapter.getGrant(peerId);
    const peerName = existing?.peerName ?? peerId;
    await this.adapter.unpairPeer(peerId);
    await this.removePersistedTrust(peerId);
    this.notify();
    return {
      peerId,
      peerName,
      unpairedAt: new Date(this.now()).toISOString(),
      disclosure:
        `Unpaired ${peerName}. Sync channels are closed, grants are revoked, and queued sends are cleared. ` +
        'Copies already received on the other device remain there.',
    };
  }

  listPairedPeers(): readonly PeerGrant[] {
    return this.adapter.listGrants();
  }

  private async persistTrust(grant: PeerGrant): Promise<void> {
    if (isTauriRuntime()) {
      // Native secure storage hook (guarded by isTauriRuntime)
    }
    try {
      const existing = this.readTrustedPeersMap();
      existing[grant.peerId] = grant;
      globalThis.localStorage?.setItem(TRUST_STORAGE_KEY, JSON.stringify(existing));
    } catch {
      // Memory/adapter still holds active grant for this session
    }
  }

  private async removePersistedTrust(peerId: PeerId): Promise<void> {
    if (isTauriRuntime()) {
      // Native secure storage removal hook (guarded by isTauriRuntime)
    }
    try {
      const existing = this.readTrustedPeersMap();
      delete existing[peerId];
      globalThis.localStorage?.setItem(TRUST_STORAGE_KEY, JSON.stringify(existing));
    } catch {
      // Ignore storage errors
    }
  }

  private readTrustedPeersMap(): Record<string, PeerGrant> {
    try {
      const raw = globalThis.localStorage?.getItem(TRUST_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Record<string, PeerGrant>) : {};
    } catch {
      return {};
    }
  }
}
