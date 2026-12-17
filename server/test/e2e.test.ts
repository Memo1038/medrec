import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { handle } from '../src/app.ts';
import { anchorDay, type AnchorDeps } from '../src/anchor-job.ts';
import { dayLeaves } from '../src/anchoring.ts';
import { seed } from '../../scripts/seed-test-data.ts';
import { asAdmin, makeCtx, sql } from './support.ts';

const ctx = makeCtx();
const APPROVE_SQL = readFileSync(new URL('../../ops/approve-doctor.sql', import.meta.url), 'utf8');

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await handle(ctx, new Request('https://x.test/functions/v1/api/' + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  return { status: res.status, body: (await res.json()) as any };
}

// An in-memory chain that behaves like the contract: one write per day, never changed.
function fakeChain(): AnchorDeps & { roots: Map<number, string> } {
  const roots = new Map<number, string>();
  return {
    roots,
    leaves: (day) => dayLeaves(sql, day),
    storedRoot: async (day) => (await sql`select root from public.anchors where day = ${day}`)[0]?.root ?? null,
    chainRoot: async (day) => roots.get(day) ?? null,
    anchorOnChain: async (day, root) => {
      if (roots.has(day)) throw new Error('AlreadyAnchored');
      roots.set(day, root);
      return '0xfake' + day;
    },
    saveRoot: async (day, root, tx) => void (await sql`insert into public.anchors (day, root, tx_hash) values (${day}, ${root}, ${tx}) on conflict do nothing`),
  };
}

describe('whole flow', () => {
  it('patient, contact, recovery, doctor approval, medicine, dose, stop, anchor, tamper', async () => {
    ctx.clock.t = Date.parse('2026-12-10T08:00:00.000Z'); // a finished day

    // Patients register by themselves.
    const patient = (await call('POST', 'register', { displayName: 'أحمد', pin: '246810', phone: '+201055550001' })).body;
    const contact = (await call('POST', 'register', { displayName: 'ابنه', pin: '135790' })).body;
    const pTok = patient.session.access_token as string;
    const cTok = contact.session.access_token as string;

    // Trusted contact.
    await call('POST', 'contacts/add', { contactPatientCode: contact.patientCode }, pTok);
    await call('POST', 'contacts/respond', { patientId: patient.userId, accept: true }, cTok);

    // A stranger who only knows the phone number gets nowhere.
    const stranger = (await call('POST', 'recovery/request', { phone: '+201055550001' })).body;
    expect((await call('POST', 'recovery/complete', { ...stranger, newPin: '864200' })).status).toBe(403);
    expect((await call('POST', 'recovery/start', { ...stranger, patientCode: 'ZZZZZZZZ' })).status).toBe(403);
    // The patient sees the request in the banner and cancels it.
    const banner = (await call('GET', 'banner', undefined, pTok)).body;
    expect(banner.recoveries.map((r: any) => r.requestId)).toContain(stranger.requestId);
    await call('POST', 'recovery/cancel', { requestId: stranger.requestId }, pTok);
    expect((await call('POST', 'recovery/status', stranger)).body.status).toBe('cancelled');

    // The doctor asks for an account: pending, and locked out of everything until approved.
    const email = 'dr.samir@example.com';
    await call('POST', 'doctor/signup', { email, password: 'longenough1', displayName: 'د. سمير' });
    let dTok = (await call('POST', 'doctor/login', { email, password: 'longenough1' })).body.session.access_token as string;
    expect((await call('GET', 'me', undefined, dTok)).body.status).toBe('pending');
    const share0 = (await call('POST', 'grants/code', {}, pTok)).body;
    expect((await call('POST', 'grants/redeem', { patientCode: patient.patientCode, code: share0.code }, dTok)).status).toBe(403);

    // The owner approves him with the supplied SQL.
    await sql.unsafe(APPROVE_SQL.replaceAll('PUT_DOCTOR_EMAIL_HERE', email));
    expect((await call('GET', 'me', undefined, dTok)).body.status).toBe('approved');

    // Doctor opens the file with a fresh share code; the old one is spent only if used.
    const share = (await call('POST', 'grants/code', {}, pTok)).body;
    const red = await call('POST', 'grants/redeem', { patientCode: patient.patientCode, code: share.code }, dTok);
    expect(red.status).toBe(200);

    // Medicine, dose, stop.
    ctx.clock.t += 60_000;
    expect((await call('POST', 'events', { patientId: patient.userId, type: 'med_add', payload: { drug: 'Augmentin', dose: '1g' } }, dTok)).body.seq).toBe(1);
    ctx.clock.t += 60_000;
    expect((await call('POST', 'events', { patientId: patient.userId, type: 'dose_log', payload: { medSeq: 1, taken: true, from: '2026-12-10' } }, pTok)).body.seq).toBe(2);
    ctx.clock.t += 60_000;
    expect((await call('POST', 'events', { patientId: patient.userId, type: 'med_stop', supersedes: 1, payload: { reason: 'انتهى' } }, dTok)).body.seq).toBe(3);
    // Rules: the patient cannot add a medicine, the doctor cannot log a dose.
    expect((await call('POST', 'events', { patientId: patient.userId, type: 'med_add', payload: { drug: 'x' } }, pTok)).status).toBe(403);
    expect((await call('POST', 'events', { patientId: patient.userId, type: 'dose_log', payload: { medSeq: 1, taken: true } }, dTok)).status).toBe(403);

    // Patient sees both doctor's records and his own.
    const mine = (await call('GET', `events?patientId=${patient.userId}`, undefined, pTok)).body.events;
    expect(mine.map((e: any) => e.event.type)).toEqual(['med_add', 'dose_log', 'med_stop']);
    expect(mine[0].payload.drug).toBe('Augmentin');

    // Verify before anchoring: fine, all pending. Then anchor the finished day.
    expect((await call('GET', `verify?patientId=${patient.userId}`, undefined, pTok)).body).toEqual({ ok: true, anchoredDays: 0, pendingEvents: 3 });
    const chain = fakeChain();
    expect(await anchorDay(20261210, chain)).toMatchObject({ status: 'anchored' });
    expect(await anchorDay(20261210, chain)).toMatchObject({ status: 'already' });
    expect((await call('GET', `verify?patientId=${patient.userId}`, undefined, dTok)).body).toEqual({ ok: true, anchoredDays: 1, pendingEvents: 0 });

    // Someone with database access rewrites a record after the fact. Verification now fails for both.
    await asAdmin(async (tx) => {
      await tx`update public.events set ciphertext = ciphertext || decode('00','hex') where patient_id = ${patient.userId} and seq = 2`;
    });
    const bad = (await call('GET', `verify?patientId=${patient.userId}`, undefined, pTok)).body;
    expect(bad).toMatchObject({ ok: false, firstBadSeq: 2 });
    // A tamper that keeps the chain intact but rewrites a whole day's hash set is caught by the anchor.
    await asAdmin(async (tx) => {
      await tx`update public.events set ciphertext = substring(ciphertext from 1 for length(ciphertext) - 1) where patient_id = ${patient.userId} and seq = 2`;
      await tx`update public.anchors set root = repeat('c', 64) where day = 20261210`;
    });
    expect((await call('GET', `verify?patientId=${patient.userId}`, undefined, pTok)).body).toMatchObject({ ok: false, anchorMismatchDay: 20261210 });

    // Real recovery: the trusted contact approves; the new PIN works, the old one does not.
    await sql`update public.anchors set root = ${(await sql`select root from public.anchors where day = 20261210`)[0].root} where day = 20261210`;
    const real = (await call('POST', 'recovery/request', { phone: '+201055550001' })).body;
    await call('POST', 'recovery/approve-contact', { requestId: real.requestId }, cTok);
    const done = await call('POST', 'recovery/complete', { ...real, newPin: '864200' });
    expect(done.status).toBe(200);
    expect((await call('POST', 'login', { patientCode: patient.patientCode, pin: '246810' })).status).toBe(401);
    expect((await call('POST', 'login', { patientCode: patient.patientCode, pin: '864200' })).status).toBe(200);
    expect((await call('GET', 'me', undefined, pTok)).status).toBe(401); // old session is gone
    // The doctor's access survives a recovery: it was granted by the patient, not by the PIN.
    dTok = (await call('POST', 'doctor/login', { email, password: 'longenough1' })).body.session.access_token;
    expect((await call('GET', `events?patientId=${patient.userId}`, undefined, dTok)).status).toBe(200);
  });

  it('the seed script produces a patient who can sign in and a pending doctor', async () => {
    const r = await seed('https://x.test/functions/v1/api', async (url, init) => handle(ctx, new Request(url, init)));
    expect((await call('POST', 'login', { patientCode: r.patientCode, pin: r.pin })).status).toBe(200);
    const d = (await call('POST', 'doctor/login', { email: r.doctorEmail, password: r.doctorPassword })).body.session.access_token;
    expect((await call('GET', 'me', undefined, d)).body.status).toBe('pending');
  });
});
