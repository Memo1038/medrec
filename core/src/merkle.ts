import { createHash } from 'node:crypto';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** Binary tree over hex hashes; an odd node is promoted unchanged. */
function levels(leaves: string[]): string[][] {
  if (leaves.length === 0) throw new Error('merkle: no leaves');
  const out: string[][] = [leaves];
  while (out[out.length - 1].length > 1) {
    const cur = out[out.length - 1];
    const next: string[] = [];
    for (let i = 0; i < cur.length; i += 2) {
      next.push(i + 1 < cur.length ? sha(cur[i] + cur[i + 1]) : cur[i]);
    }
    out.push(next);
  }
  return out;
}

export function merkleRoot(hashes: string[]): string {
  const l = levels(hashes);
  return l[l.length - 1][0];
}

/** One entry per level; '' means the node had no sibling at that level. */
export function merkleProof(hashes: string[], index: number): string[] {
  if (index < 0 || index >= hashes.length) throw new Error('merkle: index out of range');
  const ls = levels(hashes);
  const proof: string[] = [];
  let idx = index;
  for (let lv = 0; lv < ls.length - 1; lv++) {
    const sib = idx ^ 1;
    proof.push(sib < ls[lv].length ? ls[lv][sib] : '');
    idx = idx >> 1;
  }
  return proof;
}

export function verifyProof(leaf: string, index: number, proof: string[], root: string): boolean {
  let acc = leaf;
  let idx = index;
  for (const sib of proof) {
    if (sib !== '') acc = idx % 2 === 0 ? sha(acc + sib) : sha(sib + acc);
    idx = idx >> 1;
  }
  return acc === root;
}
