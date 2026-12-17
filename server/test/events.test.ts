import { describe, it, expect } from 'vitest';
import { verifyChain } from '../../core/src/index.ts';
import { appendEvent, readEvents } from '../src/events.ts';
import { HttpError } from '../src/errors.ts';
import { makeCtx, newDoctor, newPatient, grant, sql } from './support.ts';

const ctx = makeCtx();
const fail = async (p: Promise<unknown>, status: number) => {
  const e = await p.then(() => null, (e) => e);
  expect(e).toBeInstanceOf(HttpError);
  expect((e as HttpError).status).toBe(status);
};

describe('appendEvent', () => {
  it('doctor with a grant adds a medication; patient reads it back', async () => {
    const p = await newPatient(ctx);
    const d = await newDoctor();
    await grant(p.id, d);
    const r = await appendEvent(ctx, d, { patientId: p.id, type: 'med_add', payload: { drug: 'باراسيتامول', dose: '500 mg' } });
    expect(r.seq).toBe(1);
    const evs = await readEvents(ctx, p.id, p.id);
    expect(evs).toHaveLength(1);
    expect(evs[0].payload).toEqual({ drug: 'باراسيتامول', dose: '500 mg' });
    expect(evs[0].hash).toBe(r.hash);
  });

  it('doctor without a grant: 403', async () => {
    const p = await newPatient(ctx);
    const d = await newDoctor();
    await fail(appendEvent(ctx, d, { patientId: p.id, type: 'med_add', payload: { drug: 'x' } }), 403);
  });

  it('pending doctor: 403 even with a grant row', async () => {
    const p = await newPatient(ctx);
    const d = await newDoctor(false);
    await grant(p.id, d);
    await fail(appendEvent(ctx, d, { patientId: p.id, type: 'med_add', payload: { drug: 'x' } }), 403);
  });

  it('patient cannot add a medication; doctor cannot log a dose', async () => {
    const p = await newPatient(ctx);
    const d = await newDoctor();
    await grant(p.id, d);
    await fail(appendEvent(ctx, p.id, { patientId: p.id, type: 'med_add', payload: { drug: 'x' } }), 403);
    await fail(appendEvent(ctx, d, { patientId: p.id, type: 'dose_log', payload: { medSeq: 1, taken: true } }), 403);
  });

  it('patient cannot write into another patient file', async () => {
    const a = await newPatient(ctx);
    const b = await newPatient(ctx);
    await fail(appendEvent(ctx, a.id, { patientId: b.id, type: 'dose_log', payload: { medSeq: 1, taken: true } }), 403);
  });

  it('patient logs a dose for a medication already stopped: recorded', async () => {
    const p = await newPatient(ctx);
    const d = await newDoctor();
    await grant(p.id, d);
    const med = await appendEvent(ctx, d, { patientId: p.id, type: 'med_add', payload: { drug: 'x' } });
    await appendEvent(ctx, d, { patientId: p.id, type: 'med_stop', payload: {}, supersedes: med.seq });
    const dose = await appendEvent(ctx, p.id, { patientId: p.id, type: 'dose_log', payload: { medSeq: med.seq, taken: true } });
    expect(dose.seq).toBe(3);
  });

  it('revoked doctor cannot read or append; the patient still reads everything', async () => {
    const p = await newPatient(ctx);
    const d = await newDoctor();
    await grant(p.id, d);
    await appendEvent(ctx, d, { patientId: p.id, type: 'lab_add', payload: { name: 'CBC' } });
    await sql`update public.grants set revoked_at = now() where patient_id = ${p.id}`;
    await fail(readEvents(ctx, d, p.id), 403);
    await fail(appendEvent(ctx, d, { patientId: p.id, type: 'lab_add', payload: { name: 'x' } }), 403);
    expect(await readEvents(ctx, p.id, p.id)).toHaveLength(1);
  });

  it('Arabic with diacritics, emoji and long notes keep the same hash after a round trip', async () => {
    const p = await newPatient(ctx);
    const d = await newDoctor();
    await grant(p.id, d);
    const notes = 'ملاحظة طويلة '.repeat(100) + ' 💊 مَعَ شَدَّة';
    const r = await appendEvent(ctx, d, { patientId: p.id, type: 'med_add', payload: { drug: 'دواء 💊', notes } });
    const evs = await readEvents(ctx, p.id, p.id);
    expect(evs[0].hash).toBe(r.hash);
    expect(verifyChain(evs.map((e) => ({ ...e.event, hash: e.hash })))).toEqual({ ok: true });
  });

  it('concurrent appends get distinct consecutive seq and a valid chain', async () => {
    const p = await newPatient(ctx);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => appendEvent(ctx, p.id, { patientId: p.id, type: 'dose_log', payload: { medSeq: 1, taken: true, note: 'n' + i } })),
    );
    expect(results.map((r) => r.seq).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
    const evs = await readEvents(ctx, p.id, p.id);
    expect(verifyChain(evs.map((e) => ({ ...e.event, hash: e.hash })))).toEqual({ ok: true });
  });

  it('validation: missing drug, oversized payload, med_stop without supersedes, unknown type', async () => {
    const p = await newPatient(ctx);
    const d = await newDoctor();
    await grant(p.id, d);
    await fail(appendEvent(ctx, d, { patientId: p.id, type: 'med_add', payload: {} }), 400);
    await fail(appendEvent(ctx, d, { patientId: p.id, type: 'med_add', payload: { drug: 'x', notes: 'a'.repeat(30000) } }), 400);
    await fail(appendEvent(ctx, d, { patientId: p.id, type: 'med_stop', payload: {} }), 400);
    await fail(appendEvent(ctx, d, { patientId: p.id, type: 'delete_all' as never, payload: {} }), 400);
    await fail(appendEvent(ctx, d, { patientId: p.id, type: 'med_stop', payload: {}, supersedes: 99 }), 400);
  });

  it('ordering follows the server sequence, not the clock', async () => {
    const c2 = makeCtx();
    const p = await newPatient(c2);
    await appendEvent(c2, p.id, { patientId: p.id, type: 'dose_log', payload: { medSeq: 1, taken: true } });
    c2.clock.t -= 3600_000; // clock goes backwards
    await appendEvent(c2, p.id, { patientId: p.id, type: 'dose_log', payload: { medSeq: 1, taken: false } });
    const evs = await readEvents(c2, p.id, p.id);
    expect(evs.map((e) => e.event.seq)).toEqual([1, 2]);
    expect(verifyChain(evs.map((e) => ({ ...e.event, hash: e.hash })))).toEqual({ ok: true });
  });
});
