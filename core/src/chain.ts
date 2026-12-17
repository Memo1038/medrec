import { createHash } from 'node:crypto';
import { canonicalize } from './canonical';
import { GENESIS_HASH, type HealthEvent } from './event';

export { GENESIS_HASH };

export function eventHash(e: HealthEvent): string {
  return createHash('sha256').update(canonicalize(e)).digest('hex');
}

export type ChainResult = { ok: true } | { ok: false; firstBadSeq: number };

/** Events must be the full history of one patient, ordered by seq. */
export function verifyChain(events: (HealthEvent & { hash: string })[]): ChainResult {
  let prevHash = GENESIS_HASH;
  for (const ev of events) {
    const { hash, ...bare } = ev;
    if (bare.prevHash !== prevHash) return { ok: false, firstBadSeq: ev.seq };
    if (eventHash(bare) !== hash) return { ok: false, firstBadSeq: ev.seq };
    prevHash = hash;
  }
  return { ok: true };
}
