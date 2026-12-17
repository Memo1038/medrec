import { HttpError } from './errors.ts';
import { requireApproved } from './access.ts';
import { randomDigits, sha256Hex, timingSafeEqual } from './crypto.ts';
import type { Ctx } from './ports.ts';

const CODE_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;

export async function createGrantCode(ctx: Ctx, userId: string): Promise<{ code: string; expiresAt: string }> {
  const me = await requireApproved(ctx, userId);
  if (me.role !== 'patient') throw new HttpError(403, 'patients_only');
  const now = ctx.now();
  const code = randomDigits(6);
  const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
  await ctx.sql.begin(async (tx) => {
    await tx`update public.grant_codes set used_at = ${now} where patient_id = ${userId} and used_at is null`;
    await tx`insert into public.grant_codes (patient_id, code_hash, expires_at)
             values (${userId}, ${await sha256Hex(`${userId}:${code}`)}, ${expiresAt})`;
  });
  return { code, expiresAt: expiresAt.toISOString() };
}

export async function redeemGrantCode(
  ctx: Ctx,
  userId: string,
  input: { patientCode: string; code: string },
): Promise<{ patientId: string; displayName: string | null }> {
  const me = await requireApproved(ctx, userId);
  if (me.role !== 'doctor') throw new HttpError(403, 'doctors_only');
  const invalid = new HttpError(403, 'invalid_code');
  const [p] = await ctx.sql`select id, display_name from public.profiles
                             where patient_code = ${String(input.patientCode).toUpperCase()} and role = 'patient'`;
  if (!p) throw invalid;
  const now = ctx.now();
  const [gc] = await ctx.sql`select id, code_hash, attempts from public.grant_codes
                              where patient_id = ${p.id} and used_at is null and expires_at > ${now}
                              order by expires_at desc limit 1`;
  if (!gc || gc.attempts >= MAX_ATTEMPTS) throw invalid;
  const ok = timingSafeEqual(gc.code_hash, await sha256Hex(`${p.id}:${String(input.code)}`));
  if (!ok) {
    await ctx.sql`update public.grant_codes set attempts = attempts + 1 where id = ${gc.id}`;
    throw invalid;
  }
  await ctx.sql.begin(async (tx) => {
    await tx`update public.grant_codes set used_at = ${now} where id = ${gc.id}`;
    await tx`insert into public.grants (patient_id, doctor_id) values (${p.id}, ${userId})
             on conflict (patient_id, doctor_id) where revoked_at is null do nothing`;
  });
  return { patientId: p.id, displayName: p.display_name };
}

export async function revokeGrant(ctx: Ctx, userId: string, input: { doctorId: string }): Promise<{ ok: true }> {
  const me = await requireApproved(ctx, userId);
  if (me.role !== 'patient') throw new HttpError(403, 'patients_only');
  await ctx.sql`update public.grants set revoked_at = ${ctx.now()}
                 where patient_id = ${userId} and doctor_id = ${input.doctorId} and revoked_at is null`;
  return { ok: true };
}

export async function listPatients(ctx: Ctx, userId: string) {
  const me = await requireApproved(ctx, userId);
  if (me.role !== 'doctor') throw new HttpError(403, 'doctors_only');
  const rows = await ctx.sql`select p.id, p.display_name, p.patient_code from public.grants g
                              join public.profiles p on p.id = g.patient_id
                              where g.doctor_id = ${userId} and g.revoked_at is null order by g.created_at desc`;
  return rows.map((r) => ({ patientId: r.id as string, displayName: r.display_name as string | null, patientCode: r.patient_code as string }));
}

export async function listDoctors(ctx: Ctx, userId: string) {
  const me = await requireApproved(ctx, userId);
  if (me.role !== 'patient') throw new HttpError(403, 'patients_only');
  const rows = await ctx.sql`select p.id, p.display_name, g.created_at from public.grants g
                              join public.profiles p on p.id = g.doctor_id
                              where g.patient_id = ${userId} and g.revoked_at is null order by g.created_at desc`;
  return rows.map((r) => ({ doctorId: r.id as string, displayName: r.display_name as string | null, since: (r.created_at as Date).toISOString() }));
}
