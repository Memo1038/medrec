import { describe, it, expect } from 'vitest';
import { merkleRoot } from '../../core/src/index.ts';
import { appendEvent } from '../src/events.ts';
import { createGrantCode, redeemGrantCode, revokeGrant, listPatients, listDoctors } from '../src/grants.ts';
import { verifyPatient, dayLeaves } from '../src/anchoring.ts';
import { HttpError } from '../src/errors.ts';
import { makeCtx, newDoctor, newPatient, sql, asAdmin } from './support.ts';

const ctx = makeCtx();
const status = async (p: Promise<unknown>) => ((await p.then(() => null, (e) => e)) as HttpError | null)?.status;

describe('grant codes', () => {
  it('patient creates a 6-digit code; doctor redeems it once and gets access', async () => {
    const p = await newPatient(ctx);
    const d = await newDoctor();
    const { code } = await createGrantCode(ctx, p.id);
    expect(code).toMatch(/^\d{6}$/);
    const r = await redeemGrantCode(ctx, d, { patientCode: p.code, code });
    expect(r.patientId).toBe(p.id);
    expect((await listPatients(ctx, d)).map((x) => x.patientId)).toContain(p.id);
    expect((await listDoctors(ctx, p.id)).map((x) => x.doctorId)).toContain(d);
    expect(await status(redeemGrantCode(ctx, await newDoctor(), { patientCode: p.code, code }))).toBe(403); // used
  });

  it('expires after 10 minutes', async () => {
    const c = makeCtx();
    const p = await newPatient(c);
    const d = await newDoctor();
    const { code } = await createGrantCode(c, p.id);
    c.clock.t += 10 * 60_000 + 1;
    expect(await status(redeemGrantCode(c, d, { patientCode: p.code, code }))).toBe(403);
  });

  it('five wrong attempts kill the code even if the right one follows', async () => {
    const p = await newPatient(ctx);
    const d = await newDoctor();
    const { code } = await createGrantCode(ctx, p.id);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect(await status(redeemGrantCode(ctx, d, { patientCode: p.code, code: wrong }))).toBe(403);
    expect(await status(redeemGrantCode(ctx, d, { patientCode: p.code, code }))).toBe(403);
  });

  it('a new code replaces the previous one; unknown patient code gives the same 403', async () => {
    const p = await newPatient(ctx);
    const d = await newDoctor();
    const first = await createGrantCode(ctx, p.id);
    const second = await createGrantCode(ctx, p.id);
    if (first.code !== second.code) expect(await status(redeemGrantCode(ctx, d, { patientCode: p.code, code: first.code }))).toBe(403);
    expect(await status(redeemGrantCode(ctx, d, { patientCode: 'ZZZZZZZZ', code: '123456' }))).toBe(403);
  });

  it('pending doctor and patient cannot redeem; only a patient can create codes', async () => {
    const p = await newPatient(ctx);
    const { code } = await createGrantCode(ctx, p.id);
    expect(await status(redeemGrantCode(ctx, await newDoctor(false), { patientCode: p.code, code }))).toBe(403);
    expect(await status(redeemGrantCode(ctx, (await newPatient(ctx)).id, { patientCode: p.code, code }))).toBe(403);
    expect(await status(createGrantCode(ctx, await newDoctor()))).toBe(403);
  });

  it('revoke blocks the doctor from then on', async () => {
    const p = await newPatient(ctx);
    const d = await newDoctor();
    const { code } = await createGrantCode(ctx, p.id);
    await redeemGrantCode(ctx, d, { patientCode: p.code, code });
    await appendEvent(ctx, d, { patientId: p.id, type: 'lab_add', payload: { name: 'x' } });
    await revokeGrant(ctx, p.id, { doctorId: d });
    expect(await status(appendEvent(ctx, d, { patientId: p.id, type: 'lab_add', payload: { name: 'y' } }))).toBe(403);
  });
});

async function fileWithEvents() {
  const p = await newPatient(ctx);
  const d = await newDoctor();
  const { code } = await createGrantCode(ctx, p.id);
  await redeemGrantCode(ctx, d, { patientCode: p.code, code });
  await appendEvent(ctx, d, { patientId: p.id, type: 'med_add', payload: { drug: 'A' } });
  await appendEvent(ctx, p.id, { patientId: p.id, type: 'dose_log', payload: { medSeq: 1, taken: true } });
  await appendEvent(ctx, d, { patientId: p.id, type: 'med_stop', payload: {}, supersedes: 1 });
  return { p, d };
}

describe('verifyPatient', () => {
  it('intact file with no anchors: ok, all events pending', async () => {
    const { p } = await fileWithEvents();
    expect(await verifyPatient(ctx, p.id, p.id)).toEqual({ ok: true, anchoredDays: 0, pendingEvents: 3 });
  });

  it('intact file with the day anchored: ok', async () => {
    const c = makeCtx();
    c.clock.t = Date.parse('2026-05-01T10:00:00.000Z');
    const p = await newPatient(c);
    await appendEvent(c, p.id, { patientId: p.id, type: 'dose_log', payload: { medSeq: 1, taken: true } });
    const root = merkleRoot(await dayLeaves(c.sql, 20260501));
    await sql`insert into public.anchors (day, root, tx_hash) values (20260501, ${root}, '0x1')`;
    expect(await verifyPatient(c, p.id, p.id)).toEqual({ ok: true, anchoredDays: 1, pendingEvents: 0 });
  });

  it('a doctor with a grant can verify; a stranger cannot', async () => {
    const { p, d } = await fileWithEvents();
    expect((await verifyPatient(ctx, d, p.id)).ok).toBe(true);
    expect(await status(verifyPatient(ctx, await newDoctor(), p.id))).toBe(403);
  });

  it('altered ciphertext: reports that seq', async () => {
    const { p } = await fileWithEvents();
    await asAdmin(async (tx) => {
      await tx`update public.events set ciphertext = ciphertext || decode('00', 'hex') where patient_id = ${p.id} and seq = 2`;
    });
    expect(await verifyPatient(ctx, p.id, p.id)).toMatchObject({ ok: false, firstBadSeq: 2 });
  });

  it('altered hash column: reports the first bad seq', async () => {
    const { p } = await fileWithEvents();
    await asAdmin(async (tx) => {
      await tx`update public.events set hash = repeat('a', 64) where patient_id = ${p.id} and seq = 2`;
    });
    expect(await verifyPatient(ctx, p.id, p.id)).toMatchObject({ ok: false, firstBadSeq: 2 });
  });

  it('last event deleted by a database admin: detected', async () => {
    const { p } = await fileWithEvents();
    await asAdmin(async (tx) => {
      await tx`delete from public.events where patient_id = ${p.id} and seq = 3`;
    });
    expect(await verifyPatient(ctx, p.id, p.id)).toMatchObject({ ok: false, firstBadSeq: 3 });
  });

  it('anchored day whose contents changed: reports the day', async () => {
    const c = makeCtx();
    c.clock.t = Date.parse('2026-06-01T10:00:00.000Z');
    const p = await newPatient(c);
    await appendEvent(c, p.id, { patientId: p.id, type: 'dose_log', payload: { medSeq: 1, taken: true } });
    await sql`insert into public.anchors (day, root, tx_hash) values (20260601, ${'b'.repeat(64)}, '0x2')`;
    expect(await verifyPatient(c, p.id, p.id)).toMatchObject({ ok: false, anchorMismatchDay: 20260601 });
  });
});
