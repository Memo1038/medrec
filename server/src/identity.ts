import { createHmac, randomUUID } from 'node:crypto';
import { HttpError } from './errors.ts';
import { hasActiveGrant, requireApproved } from './access.ts';
import { randomPatientCode, sha256Hex, timingSafeEqual } from './crypto.ts';
import { syntheticEmail, type Ctx, type Session } from './ports.ts';

const MAX_PIN_FAILURES = 5;
const LOCK_MS = 15 * 60_000;
const CHALLENGE_TTL_MS = 5 * 60_000;
const RECOVERY_TTL_MS = 7 * 24 * 3600_000;
const RECOVERY_DELAY_MS = 48 * 3600_000;
const MAX_OPEN_RECOVERIES = 5;

// ------------------------------------------------------------------ helpers

/**
 * The password stored in the auth service is derived with a server-only key, so the 6-digit PIN
 * cannot be brute-forced by talking to the auth service directly and skipping our lockout.
 */
function authPassword(ctx: Ctx, patientCode: string, pin: string): string {
  return createHmac('sha256', ctx.masterKey).update(`pin:${patientCode}:${pin}`).digest('hex');
}

function checkPin(pin: unknown): string {
  const p = String(pin ?? '');
  const weak = /^(\d)\1{5}$/.test(p) || '01234567890123456789'.includes(p) || '98765432109876543210'.includes(p);
  if (!/^\d{6}$/.test(p) || weak) throw new HttpError(400, 'weak_pin');
  return p;
}

function normalizePhone(phone: unknown): string {
  const p = String(phone ?? '').replace(/[\s\-()]/g, '');
  if (!/^\+?\d{8,15}$/.test(p)) throw new HttpError(400, 'bad_phone');
  return p;
}

const normCode = (c: unknown) => String(c ?? '').trim().toUpperCase();

async function requirePatient(ctx: Ctx, userId: string) {
  const me = await requireApproved(ctx, userId);
  if (me.role !== 'patient') throw new HttpError(403, 'patients_only');
  return me;
}

// ------------------------------------------------------- registration / PIN

export async function registerPatient(
  ctx: Ctx,
  input: { displayName: string; pin: string; phone?: string },
): Promise<{ userId: string; patientCode: string; session: Session }> {
  const pin = checkPin(input.pin);
  const phone = input.phone ? normalizePhone(input.phone) : undefined;
  const displayName = String(input.displayName ?? '').trim().slice(0, 80);
  if (!displayName) throw new HttpError(400, 'name_required');
  let lastErr: unknown;
  for (let i = 0; i < 5; i++) {
    const patientCode = randomPatientCode();
    try {
      const u = await ctx.auth.createUser({
        email: syntheticEmail(patientCode),
        password: authPassword(ctx, patientCode, pin),
        appMeta: { kind: 'patient', patient_code: patientCode, ...(phone ? { phone } : {}) },
        userMeta: { display_name: displayName },
      });
      const session = await ctx.auth.sessionFor(u.id);
      return { userId: u.id, patientCode, session };
    } catch (e) {
      lastErr = e; // most likely a patient-code collision; try another code
    }
  }
  throw lastErr;
}

export async function loginPatient(ctx: Ctx, input: { patientCode: string; pin: string }): Promise<Session> {
  const code = normCode(input.patientCode);
  const now = ctx.now();
  const [lock] = await ctx.sql`select locked_until from public.login_attempts where patient_code = ${code}`;
  if (lock?.locked_until && lock.locked_until > now) throw new HttpError(429, 'locked');

  const session = await ctx.auth.signInWithPassword(syntheticEmail(code), authPassword(ctx, code, String(input.pin ?? '')));
  if (!session) {
    const [row] = await ctx.sql`
      insert into public.login_attempts (patient_code, failed_count) values (${code}, 1)
      on conflict (patient_code) do update set failed_count = public.login_attempts.failed_count + 1
      returning failed_count`;
    if (row.failed_count >= MAX_PIN_FAILURES) {
      await ctx.sql`update public.login_attempts set failed_count = 0, locked_until = ${new Date(now.getTime() + LOCK_MS)}
                     where patient_code = ${code}`;
    }
    throw new HttpError(401, 'invalid_credentials');
  }
  await ctx.sql`delete from public.login_attempts where patient_code = ${code}`;
  return session;
}

export async function signOutAll(ctx: Ctx, userId: string): Promise<{ ok: true }> {
  await ctx.auth.signOutAll(userId);
  return { ok: true };
}

// ------------------------------------------------------------------ passkeys

async function newChallenge(ctx: Ctx, purpose: 'register' | 'login', userId: string | null, challenge: string) {
  const now = ctx.now();
  await ctx.sql`delete from public.webauthn_challenges where expires_at <= ${now}`;
  const [row] = await ctx.sql`
    insert into public.webauthn_challenges (challenge, user_id, purpose, expires_at)
    values (${challenge}, ${userId}, ${purpose}, ${new Date(now.getTime() + CHALLENGE_TTL_MS)}) returning id`;
  return row.id as string;
}

/** One-time: the row is deleted as it is read, so a challenge can never be used twice. */
async function consumeChallenge(ctx: Ctx, id: string, purpose: 'register' | 'login') {
  const rows = await ctx.sql`
    delete from public.webauthn_challenges
    where id = ${String(id)}::uuid and purpose = ${purpose} and expires_at > ${ctx.now()}
    returning challenge, user_id`;
  return rows[0] as { challenge: string; user_id: string | null } | undefined;
}

export async function passkeyRegisterOptions(ctx: Ctx, userId: string) {
  const me = await requirePatient(ctx, userId);
  const existing = await ctx.sql`select credential_id from public.passkeys where user_id = ${userId}`;
  const { options, challenge } = await ctx.webauthn.registrationOptions({
    userId,
    userName: me.patientCode!,
    existingCredentialIds: existing.map((r) => r.credential_id as string),
  });
  return { challengeId: await newChallenge(ctx, 'register', userId, challenge), options };
}

export async function passkeyRegisterFinish(ctx: Ctx, userId: string, input: { challengeId: string; response: unknown }) {
  await requirePatient(ctx, userId);
  const ch = await consumeChallenge(ctx, input.challengeId, 'register');
  if (!ch || ch.user_id !== userId) throw new HttpError(400, 'passkey_failed');
  const cred = await ctx.webauthn.verifyRegistration({ response: input.response, expectedChallenge: ch.challenge });
  if (!cred) throw new HttpError(400, 'passkey_failed');
  await ctx.sql`insert into public.passkeys (user_id, credential_id, public_key, counter)
                values (${userId}, ${cred.id}, ${cred.publicKey}, ${cred.counter})`;
  return { ok: true as const };
}

export async function passkeyLoginOptions(ctx: Ctx) {
  const { options, challenge } = await ctx.webauthn.authenticationOptions();
  return { challengeId: await newChallenge(ctx, 'login', null, challenge), options };
}

export async function passkeyLoginFinish(
  ctx: Ctx,
  input: { challengeId: string; credentialId: string; response: unknown },
): Promise<Session> {
  const fail = new HttpError(401, 'invalid_credentials');
  const ch = await consumeChallenge(ctx, input.challengeId, 'login');
  if (!ch) throw fail;
  const [pk] = await ctx.sql`select user_id, public_key, counter from public.passkeys where credential_id = ${String(input.credentialId)}`;
  if (!pk) throw fail;
  const stored = Number(pk.counter);
  const res = await ctx.webauthn.verifyAuthentication({
    response: input.response,
    expectedChallenge: ch.challenge,
    credential: { id: String(input.credentialId), publicKey: pk.public_key, counter: stored },
  });
  if (!res) throw fail;
  // A counter that does not move forward means a cloned or replayed authenticator.
  if (!(res.newCounter > stored) && !(res.newCounter === 0 && stored === 0)) throw fail;
  await ctx.sql`update public.passkeys set counter = ${res.newCounter} where credential_id = ${String(input.credentialId)}`;
  return ctx.auth.sessionFor(pk.user_id);
}

// ---------------------------------------------------------- trusted contacts

export async function addTrustedContact(ctx: Ctx, userId: string, input: { contactPatientCode: string }) {
  const me = await requirePatient(ctx, userId);
  const code = normCode(input.contactPatientCode);
  if (code === me.patientCode) throw new HttpError(400, 'self_contact');
  const [c] = await ctx.sql`select id from public.profiles where patient_code = ${code} and role = 'patient'`;
  if (!c) throw new HttpError(404, 'not_found');
  await ctx.sql`insert into public.trusted_contacts (patient_id, contact_id) values (${userId}, ${c.id})
                on conflict (patient_id, contact_id) do update set status = 'pending'`;
  return { ok: true as const };
}

export async function respondTrustedContact(ctx: Ctx, userId: string, input: { patientId: string; accept: boolean }) {
  await requirePatient(ctx, userId);
  const rows = input.accept
    ? await ctx.sql`update public.trusted_contacts set status = 'active'
                     where patient_id = ${input.patientId} and contact_id = ${userId} and status = 'pending' returning 1`
    : await ctx.sql`update public.trusted_contacts set status = 'revoked'
                     where patient_id = ${input.patientId} and contact_id = ${userId} and status in ('pending','active') returning 1`;
  if (rows.length === 0) throw new HttpError(404, 'not_found');
  return { ok: true as const };
}

export async function revokeTrustedContact(ctx: Ctx, userId: string, input: { contactId: string }) {
  await requirePatient(ctx, userId);
  await ctx.sql`update public.trusted_contacts set status = 'revoked'
                 where patient_id = ${userId} and contact_id = ${input.contactId} and status <> 'revoked'`;
  return { ok: true as const };
}

export async function listTrustedContacts(ctx: Ctx, userId: string) {
  await requirePatient(ctx, userId);
  const rows = await ctx.sql`select t.contact_id, t.status, p.display_name, p.patient_code from public.trusted_contacts t
                              join public.profiles p on p.id = t.contact_id
                              where t.patient_id = ${userId} and t.status <> 'revoked' order by t.created_at`;
  return rows.map((r) => ({
    contactId: r.contact_id as string,
    status: r.status as string,
    displayName: r.display_name as string | null,
    patientCode: r.patient_code as string,
  }));
}

async function isActiveContact(ctx: Ctx, patientId: string, contactId: string) {
  const r = await ctx.sql`select 1 from public.trusted_contacts where patient_id = ${patientId} and contact_id = ${contactId} and status = 'active'`;
  return r.length > 0;
}

// ------------------------------------------------------------------ recovery

type Req = { id: string; patient_id: string; status: string; eligible_at: Date | null; expires_at: Date };

const fakeSecret = (ctx: Ctx, id: string) => createHmac('sha256', ctx.masterKey).update(`recovery-fake:${id}`).digest('hex');
const secretHash = (id: string, secret: string) => sha256Hex(`${id}:${secret}`);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The request, only if the caller holds its secret. */
async function loadWithSecret(ctx: Ctx, requestId: string, secret: string): Promise<Req | null> {
  if (!UUID.test(String(requestId))) return null;
  const [r] = await ctx.sql`select id, patient_id, status, eligible_at, expires_at, secret_hash from public.recovery_requests where id = ${requestId}`;
  if (!r) return null;
  return timingSafeEqual(r.secret_hash, await secretHash(r.id, String(secret ?? ''))) ? (r as unknown as Req) : null;
}

async function loadById(ctx: Ctx, requestId: string): Promise<Req> {
  if (!UUID.test(String(requestId))) throw new HttpError(404, 'not_found');
  const [r] = await ctx.sql`select id, patient_id, status, eligible_at, expires_at from public.recovery_requests where id = ${requestId}`;
  if (!r) throw new HttpError(404, 'not_found');
  return r as unknown as Req;
}

const isOpen = (ctx: Ctx, r: Req) => (r.status === 'pending' || r.status === 'approved') && r.expires_at > ctx.now();

/** Same response shape whether or not the phone number belongs to anyone. */
export async function requestRecovery(ctx: Ctx, input: { phone: string }): Promise<{ requestId: string; secret: string }> {
  const phone = normalizePhone(input.phone);
  const fake = () => {
    const id = randomUUID();
    return { requestId: id, secret: fakeSecret(ctx, id) };
  };
  const matches = await ctx.sql`select id from public.profiles where phone = ${phone} and role = 'patient'`;
  if (matches.length !== 1) return fake();
  const patientId = matches[0].id as string;
  const [open] = await ctx.sql`select count(*)::int as n from public.recovery_requests
                                where patient_id = ${patientId} and status in ('pending','approved') and expires_at > ${ctx.now()}`;
  if (open.n >= MAX_OPEN_RECOVERIES) return fake();
  const id = randomUUID();
  const secret = randomUUID() + randomUUID();
  await ctx.sql`insert into public.recovery_requests (id, patient_id, secret_hash, expires_at)
                values (${id}, ${patientId}, ${await secretHash(id, secret)}, ${new Date(ctx.now().getTime() + RECOVERY_TTL_MS)})`;
  return { requestId: id, secret };
}

export async function recoveryStatus(ctx: Ctx, input: { requestId: string; secret: string }) {
  const r = await loadWithSecret(ctx, input.requestId, input.secret);
  if (!r) {
    if (UUID.test(String(input.requestId)) && timingSafeEqual(fakeSecret(ctx, input.requestId), String(input.secret ?? '')))
      return { status: 'pending' as const, eligibleAt: null as string | null };
    throw new HttpError(404, 'not_found');
  }
  const status = (r.status === 'pending' || r.status === 'approved') && r.expires_at <= ctx.now() ? 'expired' : r.status;
  return { status, eligibleAt: r.eligible_at ? r.eligible_at.toISOString() : null };
}

async function approve(ctx: Ctx, r: Req, approvedBy: string | null, eligibleAt: Date) {
  if (!isOpen(ctx, r)) throw new HttpError(403, 'not_allowed');
  await ctx.sql`update public.recovery_requests set status = 'approved', approved_by = ${approvedBy}, eligible_at = ${eligibleAt}
                 where id = ${r.id} and status in ('pending','approved')`;
}

export async function approveRecoveryByContact(ctx: Ctx, userId: string, input: { requestId: string }) {
  await requirePatient(ctx, userId);
  const r = await loadById(ctx, input.requestId);
  if (!(await isActiveContact(ctx, r.patient_id, userId))) throw new HttpError(403, 'not_allowed');
  await approve(ctx, r, userId, ctx.now());
  return { ok: true as const };
}

export async function approveRecoveryByDoctor(ctx: Ctx, userId: string, input: { requestId: string }) {
  const me = await requireApproved(ctx, userId);
  if (me.role !== 'doctor') throw new HttpError(403, 'not_allowed');
  const r = await loadById(ctx, input.requestId);
  if (!(await hasActiveGrant(ctx, r.patient_id, userId))) throw new HttpError(403, 'not_allowed');
  await approve(ctx, r, userId, ctx.now());
  return { ok: true as const };
}

/** Path 3: the patient code plus the request secret start a 48-hour wait that others can cancel. */
export async function startDelayedRecovery(ctx: Ctx, input: { requestId: string; secret: string; patientCode: string }) {
  const r = await loadWithSecret(ctx, input.requestId, input.secret);
  const deny = new HttpError(403, 'not_allowed');
  if (!r || !isOpen(ctx, r)) throw deny;
  const [p] = await ctx.sql`select patient_code from public.profiles where id = ${r.patient_id}`;
  if (!p || p.patient_code !== normCode(input.patientCode)) throw deny;
  if (r.status === 'pending') await approve(ctx, r, null, new Date(ctx.now().getTime() + RECOVERY_DELAY_MS));
  return recoveryStatus(ctx, input);
}

export async function cancelRecovery(ctx: Ctx, userId: string, input: { requestId: string }) {
  const me = await requireApproved(ctx, userId);
  const r = await loadById(ctx, input.requestId);
  const allowed =
    (me.role === 'patient' && (me.id === r.patient_id || (await isActiveContact(ctx, r.patient_id, me.id)))) ||
    (me.role === 'doctor' && (await hasActiveGrant(ctx, r.patient_id, me.id)));
  if (!allowed) throw new HttpError(403, 'not_allowed');
  await ctx.sql`update public.recovery_requests set status = 'cancelled' where id = ${r.id} and status in ('pending','approved')`;
  return { ok: true as const };
}

export async function completeRecovery(ctx: Ctx, input: { requestId: string; secret: string; newPin: string }): Promise<Session> {
  const deny = new HttpError(403, 'not_allowed');
  const r = await loadWithSecret(ctx, input.requestId, input.secret);
  if (!r || r.status !== 'approved' || !r.eligible_at || r.eligible_at > ctx.now() || r.expires_at <= ctx.now()) throw deny;
  const pin = checkPin(input.newPin);
  const [p] = await ctx.sql`select patient_code from public.profiles where id = ${r.patient_id}`;
  // Single use: only one caller can flip approved -> completed.
  const won = await ctx.sql`update public.recovery_requests set status = 'completed' where id = ${r.id} and status = 'approved' returning 1`;
  if (won.length === 0) throw deny;
  await ctx.auth.setPassword(r.patient_id, authPassword(ctx, p.patient_code, pin));
  await ctx.sql`delete from public.passkeys where user_id = ${r.patient_id}`;
  await ctx.sql`delete from public.login_attempts where patient_code = ${p.patient_code}`;
  await ctx.auth.signOutAll(r.patient_id);
  return ctx.auth.sessionFor(r.patient_id);
}

/** In-app banner data: invitations to be someone's contact, and open recovery requests that concern me. */
export async function recoveryBanner(ctx: Ctx, userId: string) {
  const me = await requireApproved(ctx, userId);
  const invites =
    me.role === 'patient'
      ? await ctx.sql`select p.id, p.display_name from public.trusted_contacts t join public.profiles p on p.id = t.patient_id
                       where t.contact_id = ${userId} and t.status = 'pending'`
      : [];
  const reqs = await ctx.sql`
    select r.id, r.patient_id, r.status, r.eligible_at, p.display_name from public.recovery_requests r
    join public.profiles p on p.id = r.patient_id
    where r.status in ('pending','approved') and r.expires_at > ${ctx.now()}
      and (r.patient_id = ${userId}
           or exists (select 1 from public.trusted_contacts t where t.patient_id = r.patient_id and t.contact_id = ${userId} and t.status = 'active')
           or exists (select 1 from public.grants g where g.patient_id = r.patient_id and g.doctor_id = ${userId} and g.revoked_at is null))
    order by r.created_at desc`;
  return {
    contactInvites: invites.map((i) => ({ patientId: i.id as string, displayName: i.display_name as string | null })),
    recoveries: reqs.map((r) => ({
      requestId: r.id as string,
      patientId: r.patient_id as string,
      displayName: r.display_name as string | null,
      status: r.status as string,
      eligibleAt: r.eligible_at ? (r.eligible_at as Date).toISOString() : null,
    })),
  };
}

// ------------------------------------------------------------- doctors, refresh

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Always creates a pending doctor (the database trigger decides the role; nothing here can make an approved one). */
export async function doctorSignup(ctx: Ctx, input: { email: string; password: string; displayName: string }) {
  const email = String(input.email ?? '').trim().toLowerCase();
  const password = String(input.password ?? '');
  const displayName = String(input.displayName ?? '').trim().slice(0, 80);
  if (!EMAIL.test(email) || email.endsWith('@patients.invalid')) throw new HttpError(400, 'bad_email');
  if (password.length < 8) throw new HttpError(400, 'weak_password');
  if (!displayName) throw new HttpError(400, 'name_required');
  try {
    await ctx.auth.createUser({ email, password, appMeta: {}, userMeta: { display_name: displayName } });
  } catch {
    // Same answer whether or not the address already exists.
  }
  return { ok: true as const };
}

export async function doctorLogin(ctx: Ctx, input: { email: string; password: string }): Promise<Session> {
  const email = String(input.email ?? '').trim().toLowerCase();
  if (email.endsWith('@patients.invalid')) throw new HttpError(401, 'invalid_credentials');
  const s = await ctx.auth.signInWithPassword(email, String(input.password ?? ''));
  if (!s) throw new HttpError(401, 'invalid_credentials');
  return s;
}

export async function refreshSession(ctx: Ctx, input: { refreshToken: string }): Promise<Session> {
  const s = await ctx.auth.refresh(String(input.refreshToken ?? ''));
  if (!s) throw new HttpError(401, 'invalid_session');
  return s;
}
