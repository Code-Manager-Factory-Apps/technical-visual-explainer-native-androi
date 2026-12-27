import type { StorageAdapter } from '../contracts/platform.ts';
import type { Project } from '../contracts/project.ts';
import type {
  ConflictCopy,
  OperationId,
  PeerGrant,
  PeerId,
  PeerTransport,
  QueuedSend,
  ReplicationAckMessage,
  ReplicationMessage,
  ReplicationOpMessage,
  ShareScope,
  Tombstone,
  ValidationFailure,
  VersionVector,
} from './types.ts';
import {
  CONFLICT_ID_MARKER,
  DEFAULT_MAX_PAYLOAD_BYTES,
  isConflictCopyId,
  isRecordInScope,
  measureMessageBytes,
  stripSourceForSharing,
  validateIncomingMessage,
} from './validation.ts';
import { compareVectors, incrementVector, mergeVectors } from './version-vector.ts';

export interface ReplicationStatusSnapshot {
  readonly peerId: PeerId;
  readonly pendingCount: number;
  readonly activeGrants: number;
  readonly conflictCount: number;
  readonly connectedPeers: readonly PeerId[];
}

export interface Tier2AdapterOptions {
  readonly inner: StorageAdapter<Project>;
  readonly transport: PeerTransport;
  readonly localPeerId: PeerId;
  readonly maxPayloadBytes?: number;
  readonly baseRetryMs?: number;
  readonly maxRetryMs?: number;
  readonly now?: () => number;
  readonly onValidationFailure?: (fromPeerId: PeerId, failure: ValidationFailure) => void;
  readonly onConflict?: (conflict: ConflictCopy) => void;
  readonly onRevoked?: (fromPeerId: PeerId, reason: 'unpaired' | 'scope-revoked') => void;
}

interface RecordMeta {
  readonly timestamp: string;
  readonly originPeerId: PeerId;
}

export class Tier2ReplicationAdapter implements StorageAdapter<Project> {
  readonly tier = 'peer-sync' as const;

  private readonly inner: StorageAdapter<Project>;
  private readonly transport: PeerTransport;
  private readonly localPeerId: PeerId;
  private readonly maxPayloadBytes: number;
  private readonly baseRetryMs: number;
  private readonly maxRetryMs: number;
  private readonly now: () => number;
  private readonly onValidationFailure?: (fromPeerId: PeerId, failure: ValidationFailure) => void;
  private readonly onConflict?: (conflict: ConflictCopy) => void;
  private readonly onRevoked?: (fromPeerId: PeerId, reason: 'unpaired' | 'scope-revoked') => void;

  private readonly grants = new Map<PeerId, PeerGrant>();
  private readonly versionVectors = new Map<string, VersionVector>();
  private readonly recordMeta = new Map<string, RecordMeta>();
  private readonly tombstones = new Map<string, Tombstone>();
  private readonly seenOpIds = new Set<OperationId>();
  private readonly pendingQueue = new Map<string, QueuedSend>();
  private readonly conflicts = new Map<string, ConflictCopy>();
  private readonly statusListeners = new Set<(snapshot: ReplicationStatusSnapshot) => void>();

  private opCounter = 0;
  private unsubscribeTransport: (() => void) | null = null;
  private disposed = false;

  constructor(options: Tier2AdapterOptions) {
    this.inner = options.inner;
    this.transport = options.transport;
    this.localPeerId = options.localPeerId;
    this.maxPayloadBytes = options.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES;
    this.baseRetryMs = options.baseRetryMs ?? 500;
    this.maxRetryMs = options.maxRetryMs ?? 30_000;
    this.now = options.now ?? (() => Date.now());
    this.onValidationFailure = options.onValidationFailure;
    this.onConflict = options.onConflict;
    this.onRevoked = options.onRevoked;

    this.unsubscribeTransport = this.transport.receive((fromPeerId, message) => {
      void this.handleIncoming(fromPeerId, message);
    });
  }

  dispose(): void {
    this.disposed = true;
    if (this.unsubscribeTransport) {
      this.unsubscribeTransport();
      this.unsubscribeTransport = null;
    }
    this.statusListeners.clear();
  }

  // --- StorageAdapter<Project> methods ---

  async list(): Promise<readonly Project[]> {
    return this.inner.list();
  }

  async get(id: string): Promise<Project | null> {
    return this.inner.get(id);
  }

  async upsert(value: Project): Promise<void> {
    await this.inner.upsert(value);

    if (isConflictCopyId(value.id)) {
      // Conflict copies are local recoverable artifacts, not replicated as new primary records.
      return;
    }

    const vv = incrementVector(this.versionVectors.get(value.id), this.localPeerId);
    this.versionVectors.set(value.id, vv);
    this.tombstones.delete(value.id);
    this.recordMeta.set(value.id, { timestamp: value.updatedAt, originPeerId: this.localPeerId });

    const opId = this.nextOpId();
    this.seenOpIds.add(opId);

    for (const grant of this.grants.values()) {
      if (!grant.active) continue;
      if (!isRecordInScope(value.id, grant.scope)) continue;
      this.enqueueOp(grant, {
        kind: 'op',
        opId,
        originPeerId: this.localPeerId,
        senderPeerId: this.localPeerId,
        recordId: value.id,
        opKind: 'upsert',
        versionVector: { ...vv },
        timestamp: value.updatedAt,
        project: grant.scope.includeSource ? value : stripSourceForSharing(value),
        includesSource: grant.scope.includeSource,
        byteSize: 0,
      });
    }

    await this.flushRetries();
    this.emitStatus();
  }

  async remove(id: string): Promise<void> {
    await this.inner.remove(id);

    if (isConflictCopyId(id)) {
      this.conflicts.delete(id);
      this.emitStatus();
      return;
    }

    const deletedAt = new Date(this.now()).toISOString();
    const vv = incrementVector(this.versionVectors.get(id), this.localPeerId);
    this.versionVectors.set(id, vv);
    this.recordMeta.set(id, { timestamp: deletedAt, originPeerId: this.localPeerId });

    const opId = this.nextOpId();
    this.seenOpIds.add(opId);
    this.tombstones.set(id, { recordId: id, deletedAt, versionVector: { ...vv }, opId });

    for (const grant of this.grants.values()) {
      if (!grant.active) continue;
      if (!isRecordInScope(id, grant.scope)) continue;
      this.enqueueOp(grant, {
        kind: 'op',
        opId,
        originPeerId: this.localPeerId,
        senderPeerId: this.localPeerId,
        recordId: id,
        opKind: 'delete',
        versionVector: { ...vv },
        timestamp: deletedAt,
        includesSource: false,
        byteSize: 0,
      });
    }

    await this.flushRetries();
    this.emitStatus();
  }

  subscribe(listener: (values: readonly Project[]) => void): () => void {
    return this.inner.subscribe(listener);
  }

  async exportBundle(): Promise<Uint8Array> {
    return this.inner.exportBundle();
  }

  async importBundle(data: Uint8Array, mode: 'merge' | 'replace'): Promise<void> {
    await this.inner.importBundle(data, mode);
    const all = await this.inner.list();
    for (const project of all) {
      if (!this.versionVectors.has(project.id) && !isConflictCopyId(project.id)) {
        this.versionVectors.set(project.id, { [this.localPeerId]: 1 });
        this.recordMeta.set(project.id, { timestamp: project.updatedAt, originPeerId: this.localPeerId });
      }
    }
    this.emitStatus();
  }

  // --- Grant & Peer Management ---

  getGrant(peerId: PeerId): PeerGrant | undefined {
    return this.grants.get(peerId);
  }

  listGrants(): readonly PeerGrant[] {
    return [...this.grants.values()];
  }

  async setGrant(grant: PeerGrant): Promise<void> {
    this.grants.set(grant.peerId, grant);
    if (!grant.active) {
      this.clearQueueForPeer(grant.peerId);
      this.emitStatus();
      return;
    }

    // Purge any queued sends that are no longer in scope
    for (const [key, item] of this.pendingQueue.entries()) {
      if (item.targetPeerId === grant.peerId && !isRecordInScope(item.message.recordId, grant.scope)) {
        this.pendingQueue.delete(key);
      }
    }

    await this.syncApprovedRecordsToPeer(grant);
    if (this.transport.isConnected(grant.peerId)) {
      try {
        await this.transport.send(grant.peerId, {
          kind: 'sync-request',
          fromPeerId: this.localPeerId,
          knownVectors: Object.fromEntries(this.versionVectors.entries()),
        });
      } catch {
        // Peer may be offline; sync will happen on reconnect
      }
    }
    this.emitStatus();
  }

  async updateGrantScope(peerId: PeerId, scope: ShareScope): Promise<PeerGrant | null> {
    const existing = this.grants.get(peerId);
    if (!existing) return null;
    const updated: PeerGrant = {
      ...existing,
      scope,
      updatedAt: new Date(this.now()).toISOString(),
    };
    await this.setGrant(updated);
    return updated;
  }

  async unpairPeer(peerId: PeerId): Promise<void> {
    const existing = this.grants.get(peerId);
    if (existing) {
      this.grants.set(peerId, {
        ...existing,
        active: false,
        updatedAt: new Date(this.now()).toISOString(),
      });
    }
    this.grants.delete(peerId);
    this.clearQueueForPeer(peerId);
    try {
      await this.transport.revoke(peerId, 'unpaired');
    } catch {
      // Transport may already be offline; local revocation still succeeds immediately.
    }
    try {
      await this.transport.disconnect(peerId);
    } catch {
      // Ignore disconnect errors during immediate unpair.
    }
    this.emitStatus();
  }

  // --- Sync, Retry, Conflict & Status Inspection ---

  getPendingQueue(): readonly QueuedSend[] {
    return [...this.pendingQueue.values()];
  }

  getConflicts(): readonly ConflictCopy[] {
    return [...this.conflicts.values()];
  }

  getVersionVector(recordId: string): VersionVector | undefined {
    const vv = this.versionVectors.get(recordId);
    return vv ? { ...vv } : undefined;
  }

  getTombstone(recordId: string): Tombstone | undefined {
    return this.tombstones.get(recordId);
  }

  getStatus(): ReplicationStatusSnapshot {
    return {
      peerId: this.localPeerId,
      pendingCount: this.pendingQueue.size,
      activeGrants: [...this.grants.values()].filter((g) => g.active).length,
      conflictCount: this.conflicts.size,
      connectedPeers: this.transport.getConnectedPeers(),
    };
  }

  subscribeStatus(listener: (snapshot: ReplicationStatusSnapshot) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  async syncApprovedRecordsToPeer(grant: PeerGrant): Promise<void> {
    if (!grant.active) return;
    const projects = await this.inner.list();
    for (const project of projects) {
      if (!isRecordInScope(project.id, grant.scope)) continue;
      const vv = this.versionVectors.get(project.id) ?? incrementVector(undefined, this.localPeerId);
      this.versionVectors.set(project.id, vv);
      if (!this.recordMeta.has(project.id)) {
        this.recordMeta.set(project.id, { timestamp: project.updatedAt, originPeerId: this.localPeerId });
      }
      const opId = this.nextOpId();
      this.seenOpIds.add(opId);
      this.enqueueOp(grant, {
        kind: 'op',
        opId,
        originPeerId: this.localPeerId,
        senderPeerId: this.localPeerId,
        recordId: project.id,
        opKind: 'upsert',
        versionVector: { ...vv },
        timestamp: project.updatedAt,
        project: grant.scope.includeSource ? project : stripSourceForSharing(project),
        includesSource: grant.scope.includeSource,
        byteSize: 0,
      });
    }
    await this.flushRetries();
  }

  async flushRetries(nowOverride?: number): Promise<number> {
    if (this.disposed) return 0;
    const currentTime = nowOverride ?? this.now();
    let sentCount = 0;

    for (const [key, entry] of [...this.pendingQueue.entries()]) {
      const grant = this.grants.get(entry.targetPeerId);
      if (!grant || !grant.active || !isRecordInScope(entry.message.recordId, grant.scope)) {
        this.pendingQueue.delete(key);
        continue;
      }

      if (entry.nextRetryAt > currentTime) continue;
      if (!this.transport.isConnected(entry.targetPeerId)) continue;

      const nextAttempts = entry.attempts + 1;
      const backoff = Math.min(this.maxRetryMs, this.baseRetryMs * 2 ** Math.min(nextAttempts, 6));
      // Update attempt metadata before send so an immediate synchronous/microtask ACK is never overwritten.
      this.pendingQueue.set(key, {
        ...entry,
        attempts: nextAttempts,
        nextRetryAt: currentTime + backoff,
      });

      try {
        await this.transport.send(entry.targetPeerId, entry.message);
        sentCount += 1;
      } catch (error) {
        if (this.pendingQueue.has(key)) {
          this.pendingQueue.set(key, {
            ...entry,
            attempts: nextAttempts,
            nextRetryAt: currentTime + backoff,
            lastError: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    this.emitStatus();
    return sentCount;
  }

  // --- Internal message processing ---

  private async handleIncoming(fromPeerId: PeerId, rawMessage: ReplicationMessage): Promise<void> {
    if (this.disposed) return;

    const grant = this.grants.get(fromPeerId);
    const validation = validateIncomingMessage(fromPeerId, rawMessage, grant, this.maxPayloadBytes);
    if (!validation.ok) {
      this.onValidationFailure?.(fromPeerId, validation);
      return;
    }

    if (rawMessage.kind === 'ack') {
      this.pendingQueue.delete(this.queueKey(fromPeerId, rawMessage.opId));
      this.emitStatus();
      return;
    }

    if (rawMessage.kind === 'revoke') {
      if (grant) {
        this.grants.set(fromPeerId, {
          ...grant,
          active: false,
          updatedAt: new Date(this.now()).toISOString(),
        });
      }
      this.clearQueueForPeer(fromPeerId);
      this.onRevoked?.(fromPeerId, rawMessage.reason);
      this.emitStatus();
      return;
    }

    if (rawMessage.kind === 'sync-request') {
      if (grant) {
        await this.syncApprovedRecordsToPeer(grant);
      }
      return;
    }

    // rawMessage.kind === 'op'
    await this.applyIncomingOp(fromPeerId, rawMessage, grant!);
  }

  private async applyIncomingOp(
    fromPeerId: PeerId,
    op: ReplicationOpMessage,
    grant: PeerGrant,
  ): Promise<void> {
    // Idempotent duplicate delivery: always ACK so sender clears its queue, never re-apply.
    if (this.seenOpIds.has(op.opId)) {
      await this.sendAck(fromPeerId, op.opId);
      return;
    }
    this.seenOpIds.add(op.opId);

    const localVV = this.versionVectors.get(op.recordId);
    const order = compareVectors(op.versionVector, localVV);

    if (order === 'before' || order === 'equal') {
      await this.sendAck(fromPeerId, op.opId);
      return;
    }

    const sanitizedProject =
      op.opKind === 'upsert' && op.project
        ? grant.scope.includeSource
          ? op.project
          : stripSourceForSharing(op.project)
        : undefined;

    if (order === 'after') {
      if (op.opKind === 'upsert' && sanitizedProject) {
        this.tombstones.delete(op.recordId);
        await this.inner.upsert(sanitizedProject);
        this.recordMeta.set(op.recordId, {
          timestamp: op.timestamp,
          originPeerId: op.originPeerId,
        });
      } else if (op.opKind === 'delete') {
        this.tombstones.set(op.recordId, {
          recordId: op.recordId,
          deletedAt: op.timestamp,
          versionVector: mergeVectors(localVV, op.versionVector),
          opId: op.opId,
        });
        await this.inner.remove(op.recordId);
        this.recordMeta.set(op.recordId, {
          timestamp: op.timestamp,
          originPeerId: op.originPeerId,
        });
      }
      this.versionVectors.set(op.recordId, mergeVectors(localVV, op.versionVector));
      await this.sendAck(fromPeerId, op.opId);
      this.emitStatus();
      return;
    }

    // order === 'concurrent' -> Converge deterministically AND preserve divergent edit as recoverable copy
    await this.handleConcurrentOp(fromPeerId, op, sanitizedProject, localVV);
    this.versionVectors.set(op.recordId, mergeVectors(localVV, op.versionVector));
    await this.sendAck(fromPeerId, op.opId);
    this.emitStatus();
  }

  private async handleConcurrentOp(
    fromPeerId: PeerId,
    op: ReplicationOpMessage,
    incomingProject: Project | undefined,
    _localVV: VersionVector | undefined,
  ): Promise<void> {
    const localProject = await this.inner.get(op.recordId);
    const localMeta = this.recordMeta.get(op.recordId) ?? {
      timestamp: localProject?.updatedAt ?? '',
      originPeerId: this.localPeerId,
    };

    const incomingWins =
      op.timestamp > localMeta.timestamp ||
      (op.timestamp === localMeta.timestamp && op.originPeerId > localMeta.originPeerId);

    if (op.opKind === 'upsert' && incomingProject) {
      if (localProject) {
        if (incomingWins) {
          // Incoming wins primary slot; preserve local edit as labeled recoverable copy.
          await this.saveConflictCopy(op.recordId, this.localPeerId, op.opId, localProject, 'Local edit');
          this.tombstones.delete(op.recordId);
          await this.inner.upsert(incomingProject);
          this.recordMeta.set(op.recordId, {
            timestamp: op.timestamp,
            originPeerId: op.originPeerId,
          });
        } else {
          // Local wins primary slot; preserve incoming edit as labeled recoverable copy.
          const peerLabel = this.grants.get(fromPeerId)?.peerName ?? fromPeerId;
          await this.saveConflictCopy(op.recordId, op.originPeerId, op.opId, incomingProject, peerLabel);
        }
      } else {
        // Local was deleted concurrently while remote edited: preserve remote edit as primary so edit is never lost.
        this.tombstones.delete(op.recordId);
        await this.inner.upsert(incomingProject);
        this.recordMeta.set(op.recordId, {
          timestamp: op.timestamp,
          originPeerId: op.originPeerId,
        });
      }
      return;
    }

    if (op.opKind === 'delete' && localProject) {
      // Concurrent delete vs local edit: never silently wipe local edit; keep as recoverable copy if delete wins.
      if (incomingWins) {
        await this.saveConflictCopy(
          op.recordId,
          this.localPeerId,
          op.opId,
          localProject,
          'Local edit kept before remote delete',
        );
        await this.inner.remove(op.recordId);
        this.tombstones.set(op.recordId, {
          recordId: op.recordId,
          deletedAt: op.timestamp,
          versionVector: { ...op.versionVector },
          opId: op.opId,
        });
        this.recordMeta.set(op.recordId, {
          timestamp: op.timestamp,
          originPeerId: op.originPeerId,
        });
      }
    }
  }

  private async saveConflictCopy(
    originalProjectId: string,
    conflictingPeerId: PeerId,
    opId: OperationId,
    sourceProject: Project,
    sourceLabel: string,
  ): Promise<void> {
    const safeOpSuffix = opId.replace(/[^a-zA-Z0-9_-]/g, '').slice(-8) || 'copy';
    const safePeer = conflictingPeerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'peer';
    const conflictId = `${originalProjectId}${CONFLICT_ID_MARKER}${safePeer}-${safeOpSuffix}`;
    const label = `${sourceProject.title} (Conflict copy · ${sourceLabel})`;
    const conflictProject: Project = {
      ...sourceProject,
      id: conflictId,
      title: label,
    };

    const conflict: ConflictCopy = {
      id: conflictId,
      originalProjectId,
      conflictingPeerId,
      opId,
      detectedAt: new Date(this.now()).toISOString(),
      label,
      project: conflictProject,
    };

    this.conflicts.set(conflictId, conflict);
    await this.inner.upsert(conflictProject);
    this.onConflict?.(conflict);
  }

  private enqueueOp(grant: PeerGrant, draft: ReplicationOpMessage): void {
    const message: ReplicationOpMessage = {
      ...draft,
      byteSize: measureMessageBytes(draft),
    };
    const key = this.queueKey(grant.peerId, message.opId);
    this.pendingQueue.set(key, {
      opId: message.opId,
      targetPeerId: grant.peerId,
      message,
      attempts: 0,
      nextRetryAt: this.now(),
    });
  }

  private async sendAck(toPeerId: PeerId, opId: OperationId): Promise<void> {
    if (!this.transport.isConnected(toPeerId)) return;
    const ack: ReplicationAckMessage = {
      kind: 'ack',
      opId,
      fromPeerId: this.localPeerId,
      receivedAt: new Date(this.now()).toISOString(),
    };
    try {
      await this.transport.send(toPeerId, ack);
    } catch {
      // If offline right before ACK, sender will retry and receive ACK on next reconnect.
    }
  }

  private clearQueueForPeer(peerId: PeerId): void {
    for (const [key, entry] of this.pendingQueue.entries()) {
      if (entry.targetPeerId === peerId) {
        this.pendingQueue.delete(key);
      }
    }
  }

  private queueKey(peerId: PeerId, opId: OperationId): string {
    return `${peerId}:${opId}`;
  }

  private nextOpId(): OperationId {
    this.opCounter += 1;
    return `${this.localPeerId}:${this.now()}:${this.opCounter}`;
  }

  private emitStatus(): void {
    const snapshot = this.getStatus();
    for (const listener of this.statusListeners) {
      listener(snapshot);
    }
  }
}
