import { describe, it, expect } from 'vitest';
import { handle } from '../src/app.ts';
import { makeCtx, newDoctor } from './support.ts';

const ctx = makeCtx();
async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await handle(ctx, new Request('https://x.test/functions/v1/api' + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
}

describe('api routes', () => {
  it('end to end: register, share code, doctor adds a medicine, patient reads and verifies', async () => {
    const reg = await call('POST', '/register', { displayName: 'أحمد', pin: '246810', phone: '+201012345678' });
    expect(reg.status).toBe(200);
    const pTok = reg.body.session.access_token as string;
    const pid = reg.body.userId as string;

    const doc = await newDoctor();
    const dTok = (await ctx.auth.sessionFor(doc)).access_token;

    const gc = await call('POST', '/grants/code', {}, pTok);
    expect(gc.body.code).toMatch(/^\d{6}$/);
    const red = await call('POST', '/grants/redeem', { patientCode: reg.body.patientCode, code: gc.body.code }, dTok);
    expect(red.status).toBe(200);
    expect(red.body.patientId).toBe(pid);

    const add = await call('POST', '/events', { patientId: pid, type: 'med_add', payload: { drug: 'Augmentin' } }, dTok);
    expect(add.status).toBe(200);
    expect(add.body.seq).toBe(1);

    const list = await call('GET', `/events?patientId=${pid}`, undefined, pTok);
    expect(list.body.events).toHaveLength(1);
    expect(list.body.events[0].payload.drug).toBe('Augmentin');

    expect((await call('GET', `/verify?patientId=${pid}`, undefined, pTok)).body.ok).toBe(true);
    expect((await call('GET', '/patients', undefined, dTok)).body.patients).toHaveLength(1);
    expect((await call('GET', '/doctors', undefined, pTok)).body.doctors).toHaveLength(1);
    expect((await call('GET', '/me', undefined, pTok)).body.role).toBe('patient');
  });

  it('401 without or with a bad token; 404 unknown route; 405 wrong method; 400 bad JSON', async () => {
    expect((await call('GET', '/me')).status).toBe(401);
    expect((await call('GET', '/me', undefined, 'garbage')).status).toBe(401);
    expect((await call('POST', '/nope')).status).toBe(404);
    expect((await call('GET', '/register')).status).toBe(405);
    const res = await handle(ctx, new Request('https://x.test/api/register', { method: 'POST', body: '{not json' }));
    expect(res.status).toBe(400);
  });

  it('errors carry a code, never a stack; unexpected failures are a plain 500', async () => {
    const bad = await call('POST', '/login', { patientCode: 'ZZZZZZZZ', pin: '000000' });
    expect(bad.status).toBe(401);
    expect(bad.body).toEqual({ error: 'invalid_credentials' });
    const boom = await call('POST', '/events', { patientId: 'not-a-uuid', type: 'med_add', payload: {} }, (await ctx.auth.sessionFor(await newDoctor())).access_token);
    expect([400, 403, 404, 500]).toContain(boom.status);
    expect(JSON.stringify(boom.body)).not.toMatch(/postgres|at \w+ \(/i);
  });

  it('answers CORS preflight and adds CORS headers', async () => {
    const res = await handle(ctx, new Request('https://x.test/api/login', { method: 'OPTIONS' }));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect((await call('GET', '/me')).headers.get('access-control-allow-origin')).toBe('*');
  });

  it('recovery routes are public and keep the same shape for unknown phones', async () => {
    const r = await call('POST', '/recovery/request', { phone: '+20100000001' });
    expect(r.status).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual(['requestId', 'secret']);
    const st = await call('POST', '/recovery/status', r.body);
    expect(st.body.status).toBe('pending');
  });

  it('doctor sign-up creates a pending doctor; password login works; refresh rotates the session', async () => {
    const email = `d-${Math.random().toString(36).slice(2)}@example.com`;
    expect((await call('POST', '/doctor/signup', { email, password: 'longenough1', displayName: 'د. سمير' })).status).toBe(200);
    expect((await call('POST', '/doctor/signup', { email, password: 'otherpass99', displayName: 'x' })).status).toBe(200); // same answer
    expect((await call('POST', '/doctor/signup', { email: 'bad', password: 'longenough1', displayName: 'x' })).status).toBe(400);
    expect((await call('POST', '/doctor/signup', { email: 'a@b.co', password: 'short', displayName: 'x' })).status).toBe(400);
    expect((await call('POST', '/doctor/login', { email, password: 'wrong-pass' })).status).toBe(401);
    const login = await call('POST', '/doctor/login', { email, password: 'longenough1' });
    expect(login.status).toBe(200);
    const me = await call('GET', '/me', undefined, login.body.session.access_token);
    expect(me.body).toMatchObject({ role: 'doctor', status: 'pending' });
    expect((await call('POST', '/events', { patientId: me.body.id, type: 'med_add', payload: { drug: 'x' } }, login.body.session.access_token)).status).toBe(403);

    const r1 = await call('POST', '/refresh', { refreshToken: login.body.session.refresh_token });
    expect(r1.status).toBe(200);
    expect((await call('GET', '/me', undefined, r1.body.session.access_token)).status).toBe(200);
    expect((await call('POST', '/refresh', { refreshToken: login.body.session.refresh_token })).status).toBe(401); // single use
  });

  it('patients cannot use the doctor login door', async () => {
    const reg = await call('POST', '/register', { displayName: 'ن', pin: '246810' });
    const email = `${reg.body.patientCode.toLowerCase()}@patients.invalid`;
    expect((await call('POST', '/doctor/login', { email, password: '246810' })).status).toBe(401);
  });
});
