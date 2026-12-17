import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { merkleRoot, merkleProof, verifyProof } from '../src/merkle';

const h = (s: string) => createHash('sha256').update(s).digest('hex');
const leaves = (n: number) => Array.from({ length: n }, (_, i) => h('leaf' + i));

describe('merkle', () => {
  it('single leaf root equals the leaf', () => {
    const [a] = leaves(1);
    expect(merkleRoot([a])).toBe(a);
  });
  it('every proof verifies for 1..9 leaves', () => {
    for (let n = 1; n <= 9; n++) {
      const ls = leaves(n);
      const root = merkleRoot(ls);
      for (let i = 0; i < n; i++) {
        expect(verifyProof(ls[i], i, merkleProof(ls, i), root)).toBe(true);
      }
    }
  });
  it('a modified leaf fails its proof', () => {
    const ls = leaves(5);
    const root = merkleRoot(ls);
    expect(verifyProof(h('tampered'), 2, merkleProof(ls, 2), root)).toBe(false);
  });
  it('wrong index fails', () => {
    const ls = leaves(5);
    const root = merkleRoot(ls);
    expect(verifyProof(ls[1], 3, merkleProof(ls, 1), root)).toBe(false);
  });
  it('root changes when any leaf changes', () => {
    const ls = leaves(4);
    const r1 = merkleRoot(ls);
    ls[3] = h('x');
    expect(merkleRoot(ls)).not.toBe(r1);
  });
  it('empty list throws', () => {
    expect(() => merkleRoot([])).toThrow();
  });
});
