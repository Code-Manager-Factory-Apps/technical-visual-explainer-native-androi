import type { Project } from '../contracts/project.ts';

export type PeerId = string;
export type OperationId = string;
export type VersionVector = Record<PeerId, number>;

export type ShareScope =
  | {
      readonly kind: 'project';
      readonly projectId: string;
      readonly includeSource: boolean;
    }
  | {
      readonly kind: 'library';
      readonly includeSource: boolean;
    };

export interface PeerIdentity {
  readonly peerId: PeerId;
  readonly displayName: string;
  readonly fingerprint: string;
}

export interface PeerGrant {
  readonly peerId: PeerId;
  readonly peerName: string;
  readonly fingerprint: string;
  readonly scope: ShareScope;
  readonly grantedAt: string;
  readonly updatedAt: string;
  readonly active: boolean;
}

export type ReplicationOpKind = 'upsert' | 'delete';

export interface ReplicationOpMessage {
  readonly kind: 'op';
  readonly opId: OperationId;
  readonly originPeerId: PeerId;
  readonly senderPeerId: PeerId;
  readonly recordId: string;
  readonly opKind: ReplicationOpKind;
  readonly versionVector: VersionVector;
  readonly timestamp: string;
  readonly project?: Project;
  readonly includesSource: boolean;
  readonly byteSize: number;
}

export interface ReplicationAckMessage {
  readonly kind: 'ack';
  readonly opId: OperationId;
  readonly fromPeerId: PeerId;
  readonly receivedAt: string;
}

export interface ReplicationSyncRequestMessage {
  readonly kind: 'sync-request';
  readonly fromPeerId: PeerId;
  readonly knownVectors: Record<string, VersionVector>;
}

export interface ReplicationRevokeMessage {
  readonly kind: 'revoke';
  readonly fromPeerId: PeerId;
  readonly reason: 'unpaired' | 'scope-revoked';
  readonly timestamp: string;
}

export type ReplicationMessage =
  | ReplicationOpMessage
  | ReplicationAckMessage
  | ReplicationSyncRequestMessage
  | ReplicationRevokeMessage;

export interface InviteTicket {
  readonly inviteId: string;
  readonly peerId: PeerId;
  readonly peerName: string;
  readonly fingerprint: string;
  readonly endpoint?: string;
  readonly shortCode?: string;
  readonly expiresAt: string;
  readonly createdAt: string;
  readonly sdpOffer?: string;
}

export interface PeerSession {
  readonly peerId: PeerId;
  readonly peerName: string;
  readonly fingerprint: string;
  readonly connectedAt: string;
}

export interface PeerTransport {
  invite(localPeer: PeerIdentity, options?: { endpoint?: string; shortCode?: string; ttlMs?: number }): Promise<InviteTicket>;
  accept(ticket: InviteTicket, localPeer: PeerIdentity): Promise<PeerSession>;
  send(peerId: PeerId, message: ReplicationMessage): Promise<void>;
  receive(handler: (fromPeerId: PeerId, message: ReplicationMessage) => void): () => void;
  disconnect(peerId: PeerId): Promise<void>;
  revoke(peerId: PeerId, reason?: 'unpaired' | 'scope-revoked'): Promise<void>;
  isConnected(peerId: PeerId): boolean;
  getConnectedPeers(): readonly PeerId[];
}

export interface ConflictCopy {
  readonly id: string;
  readonly originalProjectId: string;
  readonly conflictingPeerId: PeerId;
  readonly opId: OperationId;
  readonly detectedAt: string;
  readonly label: string;
  readonly project: Project;
}

export interface Tombstone {
  readonly recordId: string;
  readonly deletedAt: string;
  readonly versionVector: VersionVector;
  readonly opId: OperationId;
}

export interface QueuedSend {
  readonly opId: OperationId;
  readonly targetPeerId: PeerId;
  readonly message: ReplicationOpMessage;
  readonly attempts: number;
  readonly nextRetryAt: number;
  readonly lastError?: string;
}

export interface ValidationFailure {
  readonly ok: false;
  readonly reason:
    | 'invalid-schema'
    | 'payload-too-large'
    | 'sender-mismatch'
    | 'untrusted-peer'
    | 'grant-inactive'
    | 'out-of-scope'
    | 'invalid-project';
  readonly detail: string;
}

export interface ValidationSuccess {
  readonly ok: true;
}

export type ValidationResult = ValidationSuccess | ValidationFailure;
