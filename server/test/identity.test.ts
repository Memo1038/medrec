import { describe, it, expect } from 'vitest';
import { HttpError } from '../src/errors.ts';
import {
  registerPatient, loginPatient, signOutAll,
  passkeyRegisterOptions, passkeyRegisterFinish, passkeyLoginOptions, passkeyLoginFinish,
  addTrustedContact, respondTrustedContact, revokeTrustedContact, listTrustedContacts,
  requestRecovery, approveRecoveryByContact, approveRecoveryByDoctor, startDelayedRecovery,
  cancelRecovery, recoveryStatus, completeRecovery, recoveryBanner,
} from '../src/identity.ts';
import { createGrantCode, redeemGrantCode } from '../src/grants.ts';
import { makeCtx, newDoctor, sql } from './support.ts';

const status = async (p: Promise<unknown>) => ((await p.then(() => null, (e) => e)) as HttpError | null)?.status;
const phone = () => '+2010' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
const H48 = 48 * 3600_000;

async function reg(ctx: ReturnType<typeof makeCtx>, over: Partial<{ displayName: string; phone: string; pin: string }> = {}) {
  const r = await registerPatient(ctx, { displayName: 'مريض', phone: phone(), pin: '246810', ...over });
  return { ...r, pin: over.pin ?? '246810', phone: (await sql`select phone from public.profiles where id = ${r.userId}`)[0].phone as string };
}

describe('registration and PIN login', () => {
  it('registers a patient with code, signs in with the PIN', async () => {
    const ctx = makeCtx();
    const p = await reg(ctx);
    expect(p.patientCode).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(await ctx.auth.verifyToken(p.session.access_token)).toBe(p.userId);
    const s = await loginPatient(ctx, { patientCode: p.patientCode.toLowerCase(), pin: p.pin });
    expect(s.user.id).toBe(p.userId);
  });

  it('rejects weak PINs and bad phones', async () => {
    const ctx = makeCtx();
    for (const pin of ['12345', '1234567', 'abcdef', '123456', '000000', '111111'])
      expect(await status(registerPatient(ctx, { displayName: 'x', pin }))).toBe(400);
    expect(await status(registerPatient(ctx, { displayName: 'x', pin: '246810', phone: 'abc' }))).toBe(400);
  });

  it('wrong PIN and unknown code give the same 401', async () => {
    const ctx = makeCtx();
    const p = await reg(ctx);
    expect(await status(loginPatient(ctx, { patientCode: p.patientCode, pin: '999999' }))).toBe(401);
    expect(await status(loginPatient(ctx, { patientCode: 'ZZZZZZZZ', pin: '999999' }))).toBe(401);
  });

  it('five wrong PINs lock for 15 minutes, even for the right PIN; then it recovers', async () => {
    const ctx = makeCtx();
    const p = await reg(ctx);
    for (let i = 0; i < 5; i++) expect(await status(loginPatient(ctx, { patientCode: p.patientCode, pin: '999999' }))).toBe(401);
    expect(await status(loginPatient(ctx, { patientCode: p.patientCode, pin: p.pin }))).toBe(429);
    ctx.clock.t += 15 * 60_000 + 1;
    expect((await loginPatient(ctx, { patientCode: p.patientCode, pin: p.pin })).user.id).toBe(p.userId);
  });

  it('a right PIN resets the failure count', async () => {
    const ctx = makeCtx();
    const p = await reg(ctx);
    for (let i = 0; i < 4; i++) await status(loginPatient(ctx, { patientCode: p.patientCode, pin: '999999' }));
    await loginPatient(ctx, { patientCode: p.patientCode, pin: p.pin });
    for (let i = 0; i < 4; i++) expect(await status(loginPatient(ctx, { patientCode: p.patientCode, pin: '999999' }))).toBe(401);
    expect((await loginPatient(ctx, { patientCode: p.patientCode, pin: p.pin })).user.id).toBe(p.userId);
  });

  it('signOutAll kills existing sessions', async () => {
    const ctx = makeCtx();
    const p = await reg(ctx);
    await signOutAll(ctx, p.userId);
    expect(await ctx.auth.verifyToken(p.session.access_token)).toBeNull();
  });
});

describe('passkeys', () => {
  async function enrol(ctx: ReturnType<typeof makeCtx>, userId: string, credentialId: string) {
    const { challengeId, options } = await passkeyRegisterOptions(ctx, userId);
    expect(options).toBeDefined();
    const [row] = await sql`select challenge from public.webauthn_challenges where id = ${challengeId}`;
    await passkeyRegisterFinish(ctx, userId, { challengeId, response: { challenge: row.challenge, credentialId } });
  }
  async function login(ctx: ReturnType<typeof makeCtx>, credentialId: string, counter: number, challengeOverride?: string) {
    const { challengeId } = await passkeyLoginOptions(ctx);
    const [row] = await sql`select challenge from public.webauthn_challenges where id = ${challengeId}`;
    return passkeyLoginFinish(ctx, { challengeId, credentialId, response: { challenge: challengeOverride ?? row.challenge, counter } });
  }

  it('register then log in with the passkey; counter must increase (replay rejected)', async () => {
    const ctx = makeCtx();
    const p = await reg(ctx);
    await enrol(ctx, p.userId, 'cred-' + p.userId);
    expect((await login(ctx, 'cred-' + p.userId, 1)).user.id).toBe(p.userId);
    expect(await status(login(ctx, 'cred-' + p.userId, 1))).toBe(401);
    expect((await login(ctx, 'cred-' + p.userId, 2)).user.id).toBe(p.userId);
  });

  it('wrong challenge and unknown credential give 401', async () => {
    const ctx = makeCtx();
    const p = await reg(ctx);
    await enrol(ctx, p.userId, 'cred-b-' + p.userId);
    expect(await status(login(ctx, 'cred-b-' + p.userId, 1, 'forged'))).toBe(401);
    expect(await status(login(ctx, 'nope', 1))).toBe(401);
  });

  it('a challenge works once and expires after 5 minutes', async () => {
    const ctx = makeCtx();
    const p = await reg(ctx);
    await enrol(ctx, p.userId, 'cred-c-' + p.userId);
    const { challengeId } = await passkeyLoginOptions(ctx);
    const [row] = await sql`select challenge from public.webauthn_challenges where id = ${challengeId}`;
    const input = { challengeId, credentialId: 'cred-c-' + p.userId, response: { challenge: row.challenge, counter: 5 } };
    await passkeyLoginFinish(ctx, input);
    expect(await status(passkeyLoginFinish(ctx, { ...input, response: { ...input.response, counter: 6 } }))).toBe(401);
    const second = await passkeyLoginOptions(ctx);
    const [r2] = await sql`select challenge from public.webauthn_challenges where id = ${second.challengeId}`;
    ctx.clock.t += 5 * 60_000 + 1;
    expect(await status(passkeyLoginFinish(ctx, { challengeId: second.challengeId, credentialId: 'cred-c-' + p.userId, response: { challenge: r2.challenge, counter: 9 } }))).toBe(401);
  });
});

describe('trusted contacts', () => {
  it('patient invites another patient by code; contact accepts; either side can end it', async () => {
    const ctx = makeCtx();
    const a = await reg(ctx);
    const b = await reg(ctx);
    await addTrustedContact(ctx, a.userId, { contactPatientCode: b.patientCode });
    expect((await recoveryBanner(ctx, b.userId)).contactInvites.map((x) => x.patientId)).toContain(a.userId);
    await respondTrustedContact(ctx, b.userId, { patientId: a.userId, accept: true });
    const [r] = await sql`select status from public.trusted_contacts where patient_id = ${a.userId}`;
    expect(r.status).toBe('active');
    expect(await listTrustedContacts(ctx, a.userId)).toMatchObject([{ contactId: b.userId, status: 'active', patientCode: b.patientCode }]);
    await revokeTrustedContact(ctx, a.userId, { contactId: b.userId });
    expect(await listTrustedContacts(ctx, a.userId)).toEqual([]);
    const [r2] = await sql`select status from public.trusted_contacts where patient_id = ${a.userId}`;
    expect(r2.status).toBe('revoked');
  });

  it('cannot add yourself, an unknown code, or a doctor', async () => {
    const ctx = makeCtx();
    const a = await reg(ctx);
    expect(await status(addTrustedContact(ctx, a.userId, { contactPatientCode: a.patientCode }))).toBe(400);
    expect(await status(addTrustedContact(ctx, a.userId, { contactPatientCode: 'ZZZZZZZZ' }))).toBe(404);
    expect(await status(addTrustedContact(ctx, await newDoctor(), { contactPatientCode: a.patientCode }))).toBe(403);
  });
});

describe('recovery', () => {
  async function setup() {
    const ctx = makeCtx();
    const p = await reg(ctx);
    return { ctx, p };
  }
  const complete = (ctx: ReturnType<typeof makeCtx>, req: { requestId: string; secret: string }, newPin = '135790') =>
    completeRecovery(ctx, { ...req, newPin });

  it('holding only the phone number never lets you in: request alone cannot complete', async () => {
    const { ctx, p } = await setup();
    const req = await requestRecovery(ctx, { phone: p.phone });
    expect(await status(complete(ctx, req))).toBe(403);
    expect((await recoveryStatus(ctx, req)).status).toBe('pending');
  });

  it('unknown phone returns the same response shape and never completes', async () => {
    const { ctx, p } = await setup();
    const real = await requestRecovery(ctx, { phone: p.phone });
    const fake = await requestRecovery(ctx, { phone: '+20100000000' });
    expect(Object.keys(fake).sort()).toEqual(Object.keys(real).sort());
    expect(fake.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await status(complete(ctx, fake))).toBe(403);
    expect((await recoveryStatus(ctx, fake)).status).toBe('pending');
  });

  it('path 1: trusted contact approval completes at once; old PIN, passkeys and sessions die', async () => {
    const { ctx, p } = await setup();
    const c = await reg(ctx);
    await addTrustedContact(ctx, p.userId, { contactPatientCode: c.patientCode });
    await respondTrustedContact(ctx, c.userId, { patientId: p.userId, accept: true });
    await sql`insert into public.passkeys (user_id, credential_id, public_key) values (${p.userId}, ${'pk-' + p.userId}, 'k')`;
    const req = await requestRecovery(ctx, { phone: p.phone });
    expect((await recoveryBanner(ctx, c.userId)).recoveries.map((x) => x.patientId)).toContain(p.userId);
    expect((await recoveryBanner(ctx, p.userId)).recoveries.length).toBe(1);
    await approveRecoveryByContact(ctx, c.userId, { requestId: req.requestId });
    const s = await complete(ctx, req, '135790');
    expect(s.user.id).toBe(p.userId);
    expect(await status(loginPatient(ctx, { patientCode: p.patientCode, pin: p.pin }))).toBe(401);
    expect((await loginPatient(ctx, { patientCode: p.patientCode, pin: '135790' })).user.id).toBe(p.userId);
    expect(await ctx.auth.verifyToken(p.session.access_token)).toBeNull();
    expect((await sql`select 1 from public.passkeys where user_id = ${p.userId}`).length).toBe(0);
    expect(await status(complete(ctx, req))).toBe(403); // single use
  });

  it('a stranger, a pending or revoked contact, and a patient without relation cannot approve', async () => {
    const { ctx, p } = await setup();
    const stranger = await reg(ctx);
    const pending = await reg(ctx);
    await addTrustedContact(ctx, p.userId, { contactPatientCode: pending.patientCode });
    const req = await requestRecovery(ctx, { phone: p.phone });
    expect(await status(approveRecoveryByContact(ctx, stranger.userId, { requestId: req.requestId }))).toBe(403);
    expect(await status(approveRecoveryByContact(ctx, pending.userId, { requestId: req.requestId }))).toBe(403);
    await respondTrustedContact(ctx, pending.userId, { patientId: p.userId, accept: true });
    await revokeTrustedContact(ctx, p.userId, { contactId: pending.userId });
    expect(await status(approveRecoveryByContact(ctx, pending.userId, { requestId: req.requestId }))).toBe(403);
  });

  it('path 2: a doctor with an active grant approves; one without a grant or pending cannot', async () => {
    const { ctx, p } = await setup();
    const doc = await newDoctor();
    const other = await newDoctor();
    const { code } = await createGrantCode(ctx, p.userId);
    await redeemGrantCode(ctx, doc, { patientCode: p.patientCode, code });
    const req = await requestRecovery(ctx, { phone: p.phone });
    expect(await status(approveRecoveryByDoctor(ctx, other, { requestId: req.requestId }))).toBe(403);
    expect(await status(approveRecoveryByDoctor(ctx, await newDoctor(false), { requestId: req.requestId }))).toBe(403);
    await approveRecoveryByDoctor(ctx, doc, { requestId: req.requestId });
    expect((await complete(ctx, req)).user.id).toBe(p.userId);
  });

  it('path 3: code + secret starts a 48h wait; cannot complete early, can after', async () => {
    const { ctx, p } = await setup();
    const req = await requestRecovery(ctx, { phone: p.phone });
    expect(await status(startDelayedRecovery(ctx, { ...req, patientCode: 'ZZZZZZZZ' }))).toBe(403);
    expect(await status(startDelayedRecovery(ctx, { requestId: req.requestId, secret: 'wrong', patientCode: p.patientCode }))).toBe(403);
    const st = await startDelayedRecovery(ctx, { ...req, patientCode: p.patientCode });
    expect(Date.parse(st.eligibleAt!)).toBe(ctx.clock.t + H48);
    expect(await status(complete(ctx, req))).toBe(403);
    ctx.clock.t += H48 - 1;
    expect(await status(complete(ctx, req))).toBe(403);
    ctx.clock.t += 2;
    expect((await complete(ctx, req)).user.id).toBe(p.userId);
  });

  it('during the wait the patient, a trusted contact or a doctor can cancel; a stranger cannot', async () => {
    for (const who of ['patient', 'contact', 'doctor'] as const) {
      const { ctx, p } = await setup();
      const c = await reg(ctx);
      const doc = await newDoctor();
      await addTrustedContact(ctx, p.userId, { contactPatientCode: c.patientCode });
      await respondTrustedContact(ctx, c.userId, { patientId: p.userId, accept: true });
      const { code } = await createGrantCode(ctx, p.userId);
      await redeemGrantCode(ctx, doc, { patientCode: p.patientCode, code });
      const req = await requestRecovery(ctx, { phone: p.phone });
      await startDelayedRecovery(ctx, { ...req, patientCode: p.patientCode });
      expect(await status(cancelRecovery(ctx, (await reg(ctx)).userId, { requestId: req.requestId }))).toBe(403);
      await cancelRecovery(ctx, { patient: p.userId, contact: c.userId, doctor: doc }[who], { requestId: req.requestId });
      expect((await recoveryStatus(ctx, req)).status).toBe('cancelled');
      ctx.clock.t += H48 + 1;
      expect(await status(complete(ctx, req))).toBe(403);
    }
  });

  it('requests expire after 7 days; weak new PIN is rejected without consuming the approval', async () => {
    const { ctx, p } = await setup();
    const c = await reg(ctx);
    await addTrustedContact(ctx, p.userId, { contactPatientCode: c.patientCode });
    await respondTrustedContact(ctx, c.userId, { patientId: p.userId, accept: true });
    const req = await requestRecovery(ctx, { phone: p.phone });
    await approveRecoveryByContact(ctx, c.userId, { requestId: req.requestId });
    expect(await status(complete(ctx, req, '123456'))).toBe(400);
    expect((await complete(ctx, req, '135790')).user.id).toBe(p.userId);

    const req2 = await requestRecovery(ctx, { phone: p.phone });
    await approveRecoveryByContact(ctx, c.userId, { requestId: req2.requestId });
    ctx.clock.t += 7 * 24 * 3600_000 + 1;
    expect(await status(complete(ctx, req2))).toBe(403);
    expect((await recoveryStatus(ctx, req2)).status).toBe('expired');
  });

  it('wrong secret on status, approve-by-id or complete reveals nothing', async () => {
    const { ctx, p } = await setup();
    const req = await requestRecovery(ctx, { phone: p.phone });
    expect(await status(recoveryStatus(ctx, { requestId: req.requestId, secret: 'bad' }))).toBe(404);
    expect(await status(complete(ctx, { requestId: req.requestId, secret: 'bad' }))).toBe(403);
  });

  it('recovery clears a lockout', async () => {
    const { ctx, p } = await setup();
    const c = await reg(ctx);
    await addTrustedContact(ctx, p.userId, { contactPatientCode: c.patientCode });
    await respondTrustedContact(ctx, c.userId, { patientId: p.userId, accept: true });
    for (let i = 0; i < 5; i++) await status(loginPatient(ctx, { patientCode: p.patientCode, pin: '999999' }));
    const req = await requestRecovery(ctx, { phone: p.phone });
    await approveRecoveryByContact(ctx, c.userId, { requestId: req.requestId });
    await complete(ctx, req, '135790');
    expect((await loginPatient(ctx, { patientCode: p.patientCode, pin: '135790' })).user.id).toBe(p.userId);
  });
});
