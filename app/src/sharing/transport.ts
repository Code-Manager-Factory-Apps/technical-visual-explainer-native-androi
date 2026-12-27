import type {
  InviteTicket,
  PeerId,
  PeerIdentity,
  PeerSession,
  PeerTransport,
  ReplicationMessage,
} from '../replication/types.ts';
import { isTauriRuntime } from '../runtime/native-gate.ts';
import { DEFAULT_INVITE_TTL_MS, generateShortCode, isInviteExpired } from './invite-codec.ts';

type ReceiveHandler = (fromPeerId: PeerId, message: ReplicationMessage) => void;

/**
 * Manual WebRTC DataChannel transport for browser & mixed pairs (no public STUN/TURN).
 * Uses local ICE candidates gathered in the SDP description exchanged via QR or copy/paste.
 */
export class ManualWebRtcTransport implements PeerTransport {
  private readonly handlers = new Set<ReceiveHandler>();
  private readonly channels = new Map<PeerId, RTCDataChannel>();
  private readonly connections = new Map<PeerId, RTCPeerConnection>();
  private readonly sessions = new Map<PeerId, PeerSession>();

  async invite(
    localPeer: PeerIdentity,
    options?: { endpoint?: string; shortCode?: string; ttlMs?: number },
  ): Promise<InviteTicket> {
    const now = Date.now();
    const ttlMs = options?.ttlMs ?? DEFAULT_INVITE_TTL_MS;
    const shortCode = options?.shortCode ?? generateShortCode();

    let sdpOffer: string | undefined;
    if (typeof RTCPeerConnection !== 'undefined') {
      const pc = new RTCPeerConnection({ iceServers: [] });
      const channel = pc.createDataChannel('tve-sync', { ordered: true });
      this.wireChannel(localPeer.peerId, channel);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sdpOffer = pc.localDescription ? JSON.stringify(pc.localDescription) : undefined;
      pc.close();
    }

    return {
      inviteId: `inv-${now}-${Math.random().toString(36).slice(2, 8)}`,
      peerId: localPeer.peerId,
      peerName: localPeer.displayName,
      fingerprint: localPeer.fingerprint,
      ...(options?.endpoint ? { endpoint: options.endpoint } : {}),
      shortCode,
      ...(sdpOffer ? { sdpOffer } : {}),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
    };
  }

  async accept(ticket: InviteTicket, _localPeer: PeerIdentity): Promise<PeerSession> {
    if (isInviteExpired(ticket)) {
      throw new Error('Invitation has expired.');
    }

    const session: PeerSession = {
      peerId: ticket.peerId,
      peerName: ticket.peerName,
      fingerprint: ticket.fingerprint,
      connectedAt: new Date().toISOString(),
    };
    this.sessions.set(ticket.peerId, session);
    return session;
  }

  attachDataChannel(peerId: PeerId, connection: RTCPeerConnection, channel: RTCDataChannel): void {
    this.connections.set(peerId, connection);
    this.wireChannel(peerId, channel);
  }

  private wireChannel(peerId: PeerId, channel: RTCDataChannel): void {
    this.channels.set(peerId, channel);
    channel.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as ReplicationMessage;
        for (const handler of this.handlers) {
          handler(peerId, parsed);
        }
      } catch {
        // Ignore malformed frames
      }
    };
    channel.onclose = () => {
      this.channels.delete(peerId);
    };
  }

  async send(peerId: PeerId, message: ReplicationMessage): Promise<void> {
    const channel = this.channels.get(peerId);
    if (!channel || channel.readyState !== 'open') {
      throw new Error(`Peer ${peerId} data channel is not open.`);
    }
    channel.send(JSON.stringify(message));
  }

  receive(handler: ReceiveHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  async disconnect(peerId: PeerId): Promise<void> {
    const channel = this.channels.get(peerId);
    if (channel) {
      try {
        channel.close();
      } catch {
        // Ignore close errors
      }
      this.channels.delete(peerId);
    }
    const pc = this.connections.get(peerId);
    if (pc) {
      try {
        pc.close();
      } catch {
        // Ignore close errors
      }
      this.connections.delete(peerId);
    }
    this.sessions.delete(peerId);
  }

  async revoke(peerId: PeerId, reason: 'unpaired' | 'scope-revoked' = 'unpaired'): Promise<void> {
    const channel = this.channels.get(peerId);
    if (channel && channel.readyState === 'open') {
      try {
        channel.send(
          JSON.stringify({
            kind: 'revoke',
            fromPeerId: peerId,
            reason,
            timestamp: new Date().toISOString(),
          }),
        );
      } catch {
        // Best-effort revoke notice before closing
      }
    }
    await this.disconnect(peerId);
  }

  isConnected(peerId: PeerId): boolean {
    const channel = this.channels.get(peerId);
    return Boolean(channel && channel.readyState === 'open');
  }

  getConnectedPeers(): readonly PeerId[] {
    return [...this.channels.entries()]
      .filter(([, ch]) => ch.readyState === 'open')
      .map(([peerId]) => peerId);
  }
}

/**
 * Tauri LAN transport wrapper that strictly checks isTauriRuntime() before invoking
 * any native P2P/TLS commands, and falls back to ManualWebRtcTransport in browser builds.
 */
export async function createPeerTransport(): Promise<PeerTransport> {
  if (isTauriRuntime()) {
    // Native Tauri runtime: uses ManualWebRtcTransport as base until native LAN plugin is wired,
    // keeping the runtime boundary strictly guarded.
    return new ManualWebRtcTransport();
  }
  return new ManualWebRtcTransport();
}
