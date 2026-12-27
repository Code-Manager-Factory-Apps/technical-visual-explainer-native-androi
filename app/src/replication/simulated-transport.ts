import type {
  InviteTicket,
  PeerId,
  PeerIdentity,
  PeerSession,
  PeerTransport,
  ReplicationMessage,
} from './types.ts';

type ReceiveHandler = (fromPeerId: PeerId, message: ReplicationMessage) => void;

/**
 * Deterministic in-process peer mesh for testing multi-peer P2P replication,
 * offline partitions, duplicate deliveries, and immediate unpair without BroadcastChannel.
 */
export class SimulatedPeerMesh {
  private readonly nodes = new Map<PeerId, SimulatedPeerTransport>();
  private readonly links = new Set<string>();
  public duplicateNextDeliveries = 0;

  register(peerId: PeerId): SimulatedPeerTransport {
    const transport = new SimulatedPeerTransport(this, peerId);
    this.nodes.set(peerId, transport);
    return transport;
  }

  connect(a: PeerId, b: PeerId): void {
    this.links.add(this.linkKey(a, b));
  }

  disconnect(a: PeerId, b: PeerId): void {
    this.links.delete(this.linkKey(a, b));
  }

  isLinked(a: PeerId, b: PeerId): boolean {
    return this.links.has(this.linkKey(a, b));
  }

  getConnectedFor(peerId: PeerId): PeerId[] {
    const out: PeerId[] = [];
    for (const other of this.nodes.keys()) {
      if (other !== peerId && this.isLinked(peerId, other)) {
        out.push(other);
      }
    }
    return out;
  }

  async dispatch(from: PeerId, to: PeerId, message: ReplicationMessage): Promise<void> {
    if (!this.isLinked(from, to)) {
      throw new Error(`No active link between ${from} and ${to}`);
    }
    const target = this.nodes.get(to);
    if (!target) {
      throw new Error(`Unknown peer ${to}`);
    }

    const copies = 1 + (this.duplicateNextDeliveries > 0 ? this.duplicateNextDeliveries : 0);
    if (this.duplicateNextDeliveries > 0) {
      this.duplicateNextDeliveries = 0;
    }

    for (let i = 0; i < copies; i += 1) {
      target.emit(from, message);
    }
  }

  private linkKey(a: PeerId, b: PeerId): string {
    return a < b ? `${a}<->${b}` : `${b}<->${a}`;
  }
}

export class SimulatedPeerTransport implements PeerTransport {
  private readonly mesh: SimulatedPeerMesh;
  private readonly selfId: PeerId;
  private readonly handlers = new Set<ReceiveHandler>();

  constructor(mesh: SimulatedPeerMesh, selfId: PeerId) {
    this.mesh = mesh;
    this.selfId = selfId;
  }

  async invite(
    localPeer: PeerIdentity,
    options?: { endpoint?: string; shortCode?: string; ttlMs?: number },
  ): Promise<InviteTicket> {
    const now = Date.now();
    return {
      inviteId: `sim-inv-${now}-${Math.random().toString(36).slice(2, 7)}`,
      peerId: localPeer.peerId,
      peerName: localPeer.displayName,
      fingerprint: localPeer.fingerprint,
      ...(options?.endpoint ? { endpoint: options.endpoint } : {}),
      ...(options?.shortCode ? { shortCode: options.shortCode } : {}),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + (options?.ttlMs ?? 600_000)).toISOString(),
    };
  }

  async accept(ticket: InviteTicket, _localPeer: PeerIdentity): Promise<PeerSession> {
    this.mesh.connect(this.selfId, ticket.peerId);
    return {
      peerId: ticket.peerId,
      peerName: ticket.peerName,
      fingerprint: ticket.fingerprint,
      connectedAt: new Date().toISOString(),
    };
  }

  async send(peerId: PeerId, message: ReplicationMessage): Promise<void> {
    await this.mesh.dispatch(this.selfId, peerId, message);
  }

  receive(handler: ReceiveHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  emit(fromPeerId: PeerId, message: ReplicationMessage): void {
    for (const handler of this.handlers) {
      handler(fromPeerId, message);
    }
  }

  async disconnect(peerId: PeerId): Promise<void> {
    this.mesh.disconnect(this.selfId, peerId);
  }

  async revoke(peerId: PeerId, reason: 'unpaired' | 'scope-revoked' = 'unpaired'): Promise<void> {
    if (this.mesh.isLinked(this.selfId, peerId)) {
      await this.mesh.dispatch(this.selfId, peerId, {
        kind: 'revoke',
        fromPeerId: this.selfId,
        reason,
        timestamp: new Date().toISOString(),
      });
    }
    this.mesh.disconnect(this.selfId, peerId);
  }

  isConnected(peerId: PeerId): boolean {
    return this.mesh.isLinked(this.selfId, peerId);
  }

  getConnectedPeers(): readonly PeerId[] {
    return this.mesh.getConnectedFor(this.selfId);
  }
}
