import { Buffer } from 'node:buffer';
import { canAppend, canonicalize, eventHash } from '../../core/src/index.ts';
import type { EventType, HealthEvent } from '../../core/src/index.ts';
import { decrypt, encrypt, eventAad } from './crypto.ts';
import { HttpError } from './errors.ts';
import { requireApproved, requireFileAccess } from './access.ts';
import type { Ctx } from './ports.ts';
import { isEventType, validatePayload } from './validate.ts';

export interface AppendInput {
  patientId: string;
  type: EventType;
  payload: unknown;
  supersedes?: number | null;
}

export interface StoredEvent {
  event: HealthEvent;
  hash: string;
  payload: Record<string, unknown>;
  /** true when the encrypted payload no longer decrypts (it was altered) */
  corrupt: boolean;
}

const MAX_ATTEMPTS = 12;

export async function appendEvent(ctx: Ctx, userId: string, input: AppendInput): Promise<{ seq: number; hash: string }> {
  const me = await requireApproved(ctx, userId);
  if (me.role !== 'doctor' && me.role !== 'patient') throw new HttpError(403, 'forbidden');
  if (!isEventType(input.type)) throw new HttpError(400, 'invalid_type');
  if (!canAppend(me.role, input.type)) throw new HttpError(403, 'forbidden');
  const supersedes = input.supersedes ?? null;
  const payload = validatePayload(input.type, input.payload, supersedes);
  await requireFileAccess(ctx, userId, input.patientId);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const [c] = await ctx.sql`select last_seq, last_hash from public.patient_counters where patient_id = ${input.patientId}`;
    if (!c) throw new HttpError(404, 'no_such_patient');
    const seq = Number(c.last_seq) + 1;
    const event: HealthEvent = {
      seq,
      patientId: input.patientId,
      authorId: userId,
      authorRole: me.role,
      type: input.type,
      payload,
      supersedes,
      createdAt: ctx.now().toISOString(),
      prevHash: c.last_hash,
    };
    const hash = eventHash(event);
    const blob = await encrypt(ctx.masterKey, eventAad(input.patientId, seq), canonicalize(payload));
    try {
      await ctx.sql`
        select public.append_event(
          ${input.patientId}::uuid, ${seq - 1}::bigint, ${event.prevHash}::text, ${hash}::text,
          ${userId}::uuid, ${me.role}::text, ${input.type}::text, ${Buffer.from(blob)}::bytea,
          ${supersedes}::bigint, ${event.createdAt}::text)`;
      return { seq, hash };
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === '40001') continue; // someone else appended first: re-read and retry
      if (code === '42501') throw new HttpError(403, 'no_access');
      if (code === '23503') throw new HttpError(400, 'invalid_supersedes');
      throw e;
    }
  }
  throw new HttpError(409, 'busy_try_again');
}

/** Decrypts one patient's whole history, ordered by seq. Never trusts the stored hash. */
export async function loadEvents(ctx: Ctx, patientId: string): Promise<StoredEvent[]> {
  const rows = await ctx.sql`
    select seq, author_id, author_role, type, ciphertext, prev_hash, hash, supersedes, created_at
      from public.events where patient_id = ${patientId} order by seq`;
  const out: StoredEvent[] = [];
  for (const r of rows) {
    const seq = Number(r.seq);
    let payload: Record<string, unknown> = {};
    let corrupt = false;
    try {
      payload = JSON.parse(await decrypt(ctx.masterKey, eventAad(patientId, seq), r.ciphertext));
    } catch {
      corrupt = true;
    }
    out.push({
      event: {
        seq,
        patientId,
        authorId: r.author_id,
        authorRole: r.author_role,
        type: r.type,
        payload,
        supersedes: r.supersedes === null ? null : Number(r.supersedes),
        createdAt: r.created_at,
        prevHash: r.prev_hash,
      },
      hash: r.hash,
      payload,
      corrupt,
    });
  }
  return out;
}

export async function readEvents(ctx: Ctx, userId: string, patientId: string): Promise<StoredEvent[]> {
  await requireFileAccess(ctx, userId, patientId);
  return loadEvents(ctx, patientId);
}
