import type { Project } from '../contracts/project.ts';
import type {
  PeerGrant,
  PeerId,
  ReplicationMessage,
  ReplicationOpMessage,
  ShareScope,
  ValidationResult,
} from './types.ts';

export const DEFAULT_MAX_PAYLOAD_BYTES = 2 * 1024 * 1024; // 2 MiB
export const CONFLICT_ID_MARKER = '--conflict-';

export function isConflictCopyId(recordId: string): boolean {
  return recordId.includes(CONFLICT_ID_MARKER);
}

export function isRecordInScope(recordId: string, scope: ShareScope): boolean {
  if (isConflictCopyId(recordId)) {
    return false;
  }
  if (scope.kind === 'library') {
    return true;
  }
  return scope.projectId === recordId;
}

export function stripSourceForSharing(project: Project): Project {
  return {
    ...project,
    source: {
      text: '',
      kind: project.source.kind,
      pageOffsets: [0],
      ...(project.source.fileName ? { fileName: project.source.fileName } : {}),
    },
  };
}

export function measureMessageBytes(msg: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(msg)).byteLength;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

export function isValidProjectShape(value: unknown, expectedId?: string): value is Project {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<Project>;
  if (p.schemaVersion !== 1) return false;
  if (typeof p.id !== 'string' || p.id.length === 0) return false;
  if (expectedId && p.id !== expectedId) return false;
  if (typeof p.revision !== 'number' || !Number.isFinite(p.revision) || p.revision < 0) return false;
  if (typeof p.title !== 'string') return false;
  if (typeof p.updatedAt !== 'string' || p.updatedAt.length === 0) return false;

  if (!p.source || typeof p.source !== 'object') return false;
  if (typeof p.source.text !== 'string') return false;
  if (!Array.isArray(p.source.pageOffsets)) return false;

  if (!p.outline || typeof p.outline !== 'object') return false;
  if (
    !Array.isArray(p.outline.sections) ||
    !Array.isArray(p.outline.steps) ||
    !Array.isArray(p.outline.terms) ||
    !Array.isArray(p.outline.quantities) ||
    !Array.isArray(p.outline.warnings) ||
    !Array.isArray(p.outline.edges)
  ) {
    return false;
  }

  if (!p.settings || typeof p.settings !== 'object') return false;
  if (typeof p.settings.format !== 'string' || typeof p.settings.orientation !== 'string') return false;

  return true;
}

export function validateIncomingMessage(
  fromPeerId: PeerId,
  message: unknown,
  grant: PeerGrant | undefined,
  maxPayloadBytes = DEFAULT_MAX_PAYLOAD_BYTES,
): ValidationResult {
  if (!message || typeof message !== 'object') {
    return { ok: false, reason: 'invalid-schema', detail: 'Message must be an object.' };
  }

  const byteSize = measureMessageBytes(message);
  if (byteSize > maxPayloadBytes) {
    return {
      ok: false,
      reason: 'payload-too-large',
      detail: `Message size ${byteSize} exceeds limit of ${maxPayloadBytes} bytes.`,
    };
  }

  const msg = message as Partial<ReplicationMessage>;
  if (msg.kind === 'ack') {
    if (typeof msg.opId !== 'string' || typeof msg.fromPeerId !== 'string') {
      return { ok: false, reason: 'invalid-schema', detail: 'Invalid ACK fields.' };
    }
    if (msg.fromPeerId !== fromPeerId) {
      return { ok: false, reason: 'sender-mismatch', detail: 'ACK sender does not match authenticated peer.' };
    }
    if (!grant) {
      return { ok: false, reason: 'untrusted-peer', detail: 'ACK from untrusted peer.' };
    }
    return { ok: true };
  }

  if (msg.kind === 'revoke') {
    if (msg.fromPeerId !== fromPeerId) {
      return { ok: false, reason: 'sender-mismatch', detail: 'Revoke sender does not match authenticated peer.' };
    }
    return { ok: true };
  }

  if (msg.kind === 'sync-request') {
    if (msg.fromPeerId !== fromPeerId || !msg.knownVectors || typeof msg.knownVectors !== 'object') {
      return { ok: false, reason: 'invalid-schema', detail: 'Invalid sync-request.' };
    }
    if (!grant || !grant.active) {
      return { ok: false, reason: 'grant-inactive', detail: 'Peer has no active grant.' };
    }
    return { ok: true };
  }

  if (msg.kind !== 'op') {
    return { ok: false, reason: 'invalid-schema', detail: 'Unknown replication message kind.' };
  }

  const op = msg as Partial<ReplicationOpMessage>;
  if (
    typeof op.opId !== 'string' ||
    op.opId.length === 0 ||
    typeof op.originPeerId !== 'string' ||
    typeof op.senderPeerId !== 'string' ||
    typeof op.recordId !== 'string' ||
    op.recordId.length === 0 ||
    (op.opKind !== 'upsert' && op.opKind !== 'delete') ||
    !op.versionVector ||
    typeof op.versionVector !== 'object' ||
    typeof op.timestamp !== 'string'
  ) {
    return { ok: false, reason: 'invalid-schema', detail: 'Missing or invalid operation fields.' };
  }

  if (op.senderPeerId !== fromPeerId) {
    return {
      ok: false,
      reason: 'sender-mismatch',
      detail: `Sender ${op.senderPeerId} does not match authenticated peer ${fromPeerId}.`,
    };
  }

  if (!grant) {
    return { ok: false, reason: 'untrusted-peer', detail: `Peer ${fromPeerId} is not paired.` };
  }

  if (!grant.active) {
    return { ok: false, reason: 'grant-inactive', detail: `Grant for peer ${fromPeerId} is inactive.` };
  }

  if (!isRecordInScope(op.recordId, grant.scope)) {
    return {
      ok: false,
      reason: 'out-of-scope',
      detail: `Record ${op.recordId} is outside peer ${fromPeerId} grant scope.`,
    };
  }

  if (op.opKind === 'upsert') {
    if (!isValidProjectShape(op.project, op.recordId)) {
      return { ok: false, reason: 'invalid-project', detail: 'Upsert payload failed project schema check.' };
    }
  }

  return { ok: true };
}
