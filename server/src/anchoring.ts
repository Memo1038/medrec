import { merkleRoot, verifyChain } from '../../core/src/index.ts';
import { requireFileAccess } from './access.ts';
import { loadEvents } from './events.ts';
import type { Ctx, Sql } from './ports.ts';

/** All event hashes of one UTC day, in the one fixed order used by both the anchor job and verification. */
export async function dayLeaves(sql: Sql, day: number): Promise<string[]> {
  const rows = await sql`select hash from public.events where day = ${day} order by patient_id, seq`;
  return rows.map((r) => r.hash as string);
}

export type VerifyResult =
  | { ok: true; anchoredDays: number; pendingEvents: number }
  | { ok: false; firstBadSeq?: number; anchorMismatchDay?: number };

export async function verifyPatient(ctx: Ctx, userId: string, patientId: string): Promise<VerifyResult> {
  await requireFileAccess(ctx, userId, patientId);
  const stored = await loadEvents(ctx, patientId);

  const corrupt = stored.find((s) => s.corrupt);
  const chain = verifyChain(stored.map((s) => ({ ...s.event, hash: s.hash })));
  let firstBad = chain.ok ? undefined : chain.firstBadSeq;
  if (corrupt && (firstBad === undefined || corrupt.event.seq < firstBad)) firstBad = corrupt.event.seq;

  // The counter remembers the true tip; a deleted tail event shows up here.
  const [c] = await ctx.sql`select last_seq, last_hash from public.patient_counters where patient_id = ${patientId}`;
  const tip = stored[stored.length - 1];
  if (c && Number(c.last_seq) > 0 && (!tip || tip.event.seq !== Number(c.last_seq) || tip.hash !== c.last_hash)) {
    const missing = tip && tip.event.seq === Number(c.last_seq) ? tip.event.seq : Math.min(Number(c.last_seq), (tip?.event.seq ?? 0) + 1);
    if (firstBad === undefined || missing < firstBad) firstBad = missing;
  }
  if (firstBad !== undefined) return { ok: false, firstBadSeq: firstBad };

  const days = [...new Set(stored.map((s) => Number(s.event.createdAt.slice(0, 10).replaceAll('-', ''))))];
  const anchors = days.length
    ? await ctx.sql`select day, root from public.anchors where day in ${ctx.sql(days)}`
    : [];
  const byDay = new Map(anchors.map((a) => [Number(a.day), a.root as string]));
  let anchoredDays = 0;
  for (const day of days.sort((a, b) => a - b)) {
    const root = byDay.get(day);
    if (!root) continue;
    const leaves = await dayLeaves(ctx.sql, day);
    if (leaves.length === 0 || merkleRoot(leaves) !== root) return { ok: false, anchorMismatchDay: day };
    anchoredDays++;
  }
  const pendingEvents = stored.filter((s) => !byDay.has(Number(s.event.createdAt.slice(0, 10).replaceAll('-', '')))).length;
  return { ok: true, anchoredDays, pendingEvents };
}
