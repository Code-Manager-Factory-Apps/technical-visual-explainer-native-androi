import type { InviteTicket } from '../replication/types.ts';

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const DEFAULT_INVITE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_MAX_SHORT_CODE_ATTEMPTS = 5;

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytes;
}

export function generateShortCode(): string {
  const bytes = randomBytes(6);
  let raw = '';
  for (let i = 0; i < 6; i += 1) {
    raw += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  }
  return `${raw.slice(0, 3)}-${raw.slice(3, 6)}`;
}

export function generateFingerprint(): string {
  const bytes = randomBytes(8);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

export function generatePeerId(prefix = 'peer'): string {
  const bytes = randomBytes(6);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${hex}`;
}

export function encodeInviteUri(ticket: InviteTicket): string {
  const params = new URLSearchParams({
    id: ticket.inviteId,
    peer: ticket.peerId,
    name: ticket.peerName,
    fp: ticket.fingerprint,
    exp: ticket.expiresAt,
    iat: ticket.createdAt,
  });
  if (ticket.endpoint) params.set('ep', ticket.endpoint);
  if (ticket.shortCode) params.set('code', ticket.shortCode);
  if (ticket.sdpOffer) params.set('sdp', ticket.sdpOffer);
  return `tve-pair://invite?${params.toString()}`;
}

export function decodeInviteUri(uriOrJson: string): InviteTicket {
  const trimmed = uriOrJson.trim();
  if (trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed) as Partial<InviteTicket>;
    return validateInviteTicket(parsed);
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('Invalid invitation format. Paste a tve-pair:// URI or JSON ticket.');
  }

  if (url.protocol !== 'tve-pair:') {
    throw new Error('Unsupported invitation protocol.');
  }

  const p = url.searchParams;
  return validateInviteTicket({
    inviteId: p.get('id') ?? '',
    peerId: p.get('peer') ?? '',
    peerName: p.get('name') ?? '',
    fingerprint: p.get('fp') ?? '',
    expiresAt: p.get('exp') ?? '',
    createdAt: p.get('iat') ?? '',
    endpoint: p.get('ep') ?? undefined,
    shortCode: p.get('code') ?? undefined,
    sdpOffer: p.get('sdp') ?? undefined,
  });
}

function validateInviteTicket(raw: Partial<InviteTicket>): InviteTicket {
  if (
    typeof raw.inviteId !== 'string' ||
    raw.inviteId.length === 0 ||
    typeof raw.peerId !== 'string' ||
    raw.peerId.length === 0 ||
    typeof raw.peerName !== 'string' ||
    raw.peerName.length === 0 ||
    typeof raw.fingerprint !== 'string' ||
    raw.fingerprint.length === 0 ||
    typeof raw.expiresAt !== 'string' ||
    raw.expiresAt.length === 0
  ) {
    throw new Error('Invitation ticket is missing required peer identity or expiry fields.');
  }

  return {
    inviteId: raw.inviteId,
    peerId: raw.peerId,
    peerName: raw.peerName,
    fingerprint: raw.fingerprint,
    expiresAt: raw.expiresAt,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt.length > 0 ? raw.createdAt : raw.expiresAt,
    ...(typeof raw.endpoint === 'string' && raw.endpoint.length > 0 ? { endpoint: raw.endpoint } : {}),
    ...(typeof raw.shortCode === 'string' && raw.shortCode.length > 0 ? { shortCode: raw.shortCode } : {}),
    ...(typeof raw.sdpOffer === 'string' && raw.sdpOffer.length > 0 ? { sdpOffer: raw.sdpOffer } : {}),
  };
}

export function isInviteExpired(ticket: InviteTicket, nowMs = Date.now()): boolean {
  const expMs = Date.parse(ticket.expiresAt);
  if (Number.isNaN(expMs)) return true;
  return nowMs > expMs;
}

export interface ShortCodeAttemptResult {
  readonly ok: boolean;
  readonly locked: boolean;
  readonly remainingAttempts: number;
  readonly reason?: 'expired' | 'locked' | 'mismatch';
}

export class ShortCodeVerifier {
  private readonly expectedNormalized: string;
  private readonly expiresAtMs: number;
  private readonly maxAttempts: number;
  private attempts = 0;

  constructor(
    expectedCode: string,
    expiresAtIso: string,
    maxAttempts = DEFAULT_MAX_SHORT_CODE_ATTEMPTS,
  ) {
    this.expectedNormalized = expectedCode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    this.expiresAtMs = Date.parse(expiresAtIso);
    this.maxAttempts = maxAttempts;
  }

  verify(candidate: string, nowMs = Date.now()): ShortCodeAttemptResult {
    if (Number.isNaN(this.expiresAtMs) || nowMs > this.expiresAtMs) {
      return { ok: false, locked: true, remainingAttempts: 0, reason: 'expired' };
    }
    if (this.attempts >= this.maxAttempts) {
      return { ok: false, locked: true, remainingAttempts: 0, reason: 'locked' };
    }

    const normalized = candidate.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (normalized.length > 0 && normalized === this.expectedNormalized) {
      return { ok: true, locked: false, remainingAttempts: this.maxAttempts - this.attempts };
    }

    this.attempts += 1;
    const remaining = Math.max(0, this.maxAttempts - this.attempts);
    return {
      ok: false,
      locked: remaining === 0,
      remainingAttempts: remaining,
      reason: remaining === 0 ? 'locked' : 'mismatch',
    };
  }
}
