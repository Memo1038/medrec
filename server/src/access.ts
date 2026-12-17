import { HttpError } from './errors.ts';
import type { Ctx } from './ports.ts';

export interface Profile {
  id: string;
  role: 'patient' | 'doctor' | 'admin';
  status: 'pending' | 'approved';
  displayName: string | null;
  patientCode: string | null;
}

export async function getProfile(ctx: Ctx, userId: string): Promise<Profile | null> {
  const [r] = await ctx.sql`select id, role, status, display_name, patient_code from public.profiles where id = ${userId}`;
  if (!r) return null;
  return { id: r.id, role: r.role, status: r.status, displayName: r.display_name, patientCode: r.patient_code };
}

/** Signed-in, approved user. Everything else is 403. */
export async function requireApproved(ctx: Ctx, userId: string): Promise<Profile> {
  const p = await getProfile(ctx, userId);
  if (!p || p.status !== 'approved') throw new HttpError(403, 'not_approved');
  return p;
}

export async function hasActiveGrant(ctx: Ctx, patientId: string, doctorId: string): Promise<boolean> {
  const r = await ctx.sql`select 1 from public.grants where patient_id = ${patientId} and doctor_id = ${doctorId} and revoked_at is null`;
  return r.length > 0;
}

/** The patient himself, or an approved doctor with an active grant. */
export async function requireFileAccess(ctx: Ctx, userId: string, patientId: string): Promise<Profile> {
  const me = await requireApproved(ctx, userId);
  if (me.role === 'patient' && me.id === patientId) return me;
  if (me.role === 'doctor' && (await hasActiveGrant(ctx, patientId, me.id))) return me;
  throw new HttpError(403, 'no_access');
}
