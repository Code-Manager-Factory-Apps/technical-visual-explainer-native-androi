import type { PeerId, VersionVector } from './types.ts';

export type VectorOrder = 'equal' | 'before' | 'after' | 'concurrent';

export function incrementVector(vector: VersionVector | undefined, peerId: PeerId): VersionVector {
  const next: Record<PeerId, number> = vector ? { ...vector } : {};
  next[peerId] = (next[peerId] ?? 0) + 1;
  return next;
}

export function mergeVectors(a: VersionVector | undefined, b: VersionVector | undefined): VersionVector {
  const merged: Record<PeerId, number> = a ? { ...a } : {};
  if (!b) return merged;
  for (const [peerId, count] of Object.entries(b)) {
    const prev = merged[peerId] ?? 0;
    if (count > prev) {
      merged[peerId] = count;
    }
  }
  return merged;
}

/**
 * Compares two version vectors a and b:
 * - 'equal': a == b
 * - 'before': a < b (a is strictly older than b)
 * - 'after': a > b (a strictly dominates b)
 * - 'concurrent': neither dominates (divergent edits)
 */
export function compareVectors(a: VersionVector | undefined, b: VersionVector | undefined): VectorOrder {
  const va = a ?? {};
  const vb = b ?? {};
  const keys = new Set([...Object.keys(va), ...Object.keys(vb)]);

  let aGreater = false;
  let bGreater = false;

  for (const key of keys) {
    const ca = va[key] ?? 0;
    const cb = vb[key] ?? 0;
    if (ca > cb) aGreater = true;
    if (cb > ca) bGreater = true;
    if (aGreater && bGreater) return 'concurrent';
  }

  if (!aGreater && !bGreater) return 'equal';
  return aGreater ? 'after' : 'before';
}
