import { merkleRoot } from '../../core/src/index.ts';

export interface AnchorDeps {
  /** Event hashes of the day in the one fixed order (see dayLeaves). */
  leaves(day: number): Promise<string[]>;
  /** Root saved in the database's anchors table. */
  storedRoot(day: number): Promise<string | null>;
  /** Root held by the contract (hex, no 0x), or null when none. */
  chainRoot(day: number): Promise<string | null>;
  /** Sends the transaction and waits for it; returns the transaction hash. */
  anchorOnChain(day: number, root: string): Promise<string>;
  saveRoot(day: number, root: string, txHash: string): Promise<void>;
}

export type AnchorResult =
  | { status: 'empty' }
  | { status: 'already' | 'anchored' | 'repaired'; root: string }
  | { status: 'mismatch'; where: 'store' | 'chain'; expected: string; found: string };

/** Safe to run again at any point: the chain is written first, the database second, and each step is skipped when already done. */
export async function anchorDay(day: number, d: AnchorDeps): Promise<AnchorResult> {
  const leaves = await d.leaves(day);
  if (leaves.length === 0) return { status: 'empty' };
  const root = merkleRoot(leaves);

  const stored = await d.storedRoot(day);
  if (stored) return stored === root ? { status: 'already', root } : { status: 'mismatch', where: 'store', expected: root, found: stored };

  const onChain = await d.chainRoot(day);
  if (onChain) {
    if (onChain !== root) return { status: 'mismatch', where: 'chain', expected: root, found: onChain };
    await d.saveRoot(day, root, 'recovered');
    return { status: 'repaired', root };
  }

  const tx = await d.anchorOnChain(day, root);
  await d.saveRoot(day, root, tx);
  return { status: 'anchored', root };
}

export type PendingResult = { day: number; status: AnchorResult['status'] | 'error'; error?: string };

/** Anchors each unanchored finished day (never today: it is still growing), oldest first. */
export async function anchorPendingDays(today: number, listDays: () => Promise<number[]>, d: AnchorDeps): Promise<PendingResult[]> {
  const days = [...new Set(await listDays())].filter((x) => x < today).sort((a, b) => a - b);
  const out: PendingResult[] = [];
  for (const day of days) {
    try {
      out.push({ day, status: (await anchorDay(day, d)).status });
    } catch (e) {
      out.push({ day, status: 'error', error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
