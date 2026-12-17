import { describe, it, expect } from 'vitest';
import { merkleRoot } from '../../core/src/index.ts';
import { anchorDay, anchorPendingDays, type AnchorDeps } from '../src/anchor-job.ts';

const LEAVES = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)];
const ROOT = merkleRoot(LEAVES);

function fakes(over: Partial<AnchorDeps> = {}) {
  const calls: string[] = [];
  const saved = new Map<number, { root: string; tx: string }>();
  const chain = new Map<number, string>();
  const deps: AnchorDeps = {
    leaves: async () => LEAVES,
    storedRoot: async (d) => saved.get(d)?.root ?? null,
    chainRoot: async (d) => chain.get(d) ?? null,
    anchorOnChain: async (d, r) => {
      calls.push(`chain:${d}`);
      chain.set(d, r);
      return '0xtx' + d;
    },
    saveRoot: async (d, r, tx) => {
      calls.push(`save:${d}`);
      saved.set(d, { root: r, tx });
    },
    ...over,
  };
  return { deps, calls, saved, chain };
}

describe('anchorDay', () => {
  it('anchors a day with events: chain first, then store', async () => {
    const f = fakes();
    expect(await anchorDay(20261201, f.deps)).toEqual({ status: 'anchored', root: ROOT });
    expect(f.calls).toEqual(['chain:20261201', 'save:20261201']);
    expect(f.saved.get(20261201)).toEqual({ root: ROOT, tx: '0xtx20261201' });
  });

  it('skips an empty day', async () => {
    const f = fakes({ leaves: async () => [] });
    expect(await anchorDay(20261201, f.deps)).toEqual({ status: 'empty' });
    expect(f.calls).toEqual([]);
  });

  it('skips a day already anchored with the same root; touches nothing', async () => {
    const f = fakes();
    f.saved.set(20261201, { root: ROOT, tx: '0x1' });
    expect(await anchorDay(20261201, f.deps)).toEqual({ status: 'already', root: ROOT });
    expect(f.calls).toEqual([]);
  });

  it('root on chain but store missing: fills the store without a second transaction', async () => {
    const f = fakes();
    f.chain.set(20261201, ROOT);
    expect(await anchorDay(20261201, f.deps)).toEqual({ status: 'repaired', root: ROOT });
    expect(f.calls).toEqual(['save:20261201']);
  });

  it('retries after a failed transaction: nothing stored, next run succeeds', async () => {
    let fail = true;
    const f = fakes();
    const real = f.deps.anchorOnChain;
    f.deps.anchorOnChain = async (d, r) => {
      if (fail) throw new Error('rpc down');
      return real(d, r);
    };
    await expect(anchorDay(20261201, f.deps)).rejects.toThrow('rpc down');
    expect(f.saved.size).toBe(0);
    fail = false;
    expect((await anchorDay(20261201, f.deps)).status).toBe('anchored');
  });

  it('retries after the store write failed: chain has it, store filled next time', async () => {
    let fail = true;
    const f = fakes();
    const realSave = f.deps.saveRoot;
    f.deps.saveRoot = async (d, r, tx) => {
      if (fail) throw new Error('db down');
      return realSave(d, r, tx);
    };
    await expect(anchorDay(20261201, f.deps)).rejects.toThrow('db down');
    fail = false;
    expect((await anchorDay(20261201, f.deps)).status).toBe('repaired');
    expect(f.calls.filter((c) => c.startsWith('chain'))).toHaveLength(1);
  });

  it('reports a mismatch when stored or chain root differs from the data (tampering)', async () => {
    const a = fakes();
    a.saved.set(20261201, { root: 'f'.repeat(64), tx: '0x1' });
    expect(await anchorDay(20261201, a.deps)).toMatchObject({ status: 'mismatch', where: 'store' });
    const b = fakes();
    b.chain.set(20261201, 'e'.repeat(64));
    expect(await anchorDay(20261201, b.deps)).toMatchObject({ status: 'mismatch', where: 'chain' });
    expect(b.calls).toEqual([]);
  });
});

describe('anchorPendingDays', () => {
  it('processes every unanchored day before today, never today, oldest first; one failure does not stop the rest', async () => {
    const f = fakes();
    const seen: number[] = [];
    f.deps.anchorOnChain = async (d, r) => {
      seen.push(d);
      if (d === 20261202) throw new Error('boom');
      f.chain.set(d, r);
      return '0x';
    };
    const results = await anchorPendingDays(20261204, async () => [20261203, 20261201, 20261202, 20261204], f.deps);
    expect(seen).toEqual([20261201, 20261202, 20261203]);
    expect(results.map((r) => [r.day, r.status])).toEqual([[20261201, 'anchored'], [20261202, 'error'], [20261203, 'anchored']]);
  });
});
