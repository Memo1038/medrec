import { describe, it, expect } from 'vitest';
import { eventHash, verifyChain, GENESIS_HASH, type HealthEvent } from '../src/index';

function build(n: number): (HealthEvent & { hash: string })[] {
  const out: (HealthEvent & { hash: string })[] = [];
  let prev = GENESIS_HASH;
  for (let seq = 1; seq <= n; seq++) {
    const e: HealthEvent = {
      seq, patientId: 'p1', authorId: 'd1', authorRole: 'doctor', type: 'med_add',
      payload: { drug: 'دواء ' + seq }, supersedes: null,
      createdAt: '2026-12-17T10:00:0' + seq + 'Z', prevHash: prev,
    };
    const hash = eventHash(e);
    out.push({ ...e, hash });
    prev = hash;
  }
  return out;
}

describe('verifyChain', () => {
  it('accepts an intact chain', () => {
    expect(verifyChain(build(3))).toEqual({ ok: true });
  });
  it('detects a changed payload at seq 2', () => {
    const c = build(3);
    c[1] = { ...c[1], payload: { drug: 'مغشوش' } };
    expect(verifyChain(c)).toEqual({ ok: false, firstBadSeq: 2 });
  });
  it('detects a removed event (seq 3 no longer links)', () => {
    const c = build(3);
    c.splice(1, 1);
    expect(verifyChain(c)).toEqual({ ok: false, firstBadSeq: 3 });
  });
  it('detects a wrong first prevHash', () => {
    const c = build(2);
    c[0] = { ...c[0], prevHash: 'f'.repeat(64) };
    expect(verifyChain(c)).toEqual({ ok: false, firstBadSeq: 1 });
  });
  it('accepts an empty chain', () => {
    expect(verifyChain([])).toEqual({ ok: true });
  });
});
