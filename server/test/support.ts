import postgres from 'postgres';
import { randomUUID, scryptSync, randomBytes } from 'node:crypto';
import type { AuthAdmin, Ctx, Session, WebAuthnPort } from '../src/ports.ts';
import { randomPatientCode } from '../src/crypto.ts';
import { DB_HOST, DB_NAME, DB_PORT } from './global-setup.ts';

export const sql = postgres({ host: DB_HOST, port: DB_PORT, user: 'postgres', database: DB_NAME, onnotice: () => {}, max: 10 });

/** In-memory stand-in for GoTrue that writes real rows into auth.users. */
export class FakeAuth implements AuthAdmin {
  passwords = new Map<string, string>(); // email -> scrypt hash
  tokens = new Map<string, string>(); // access token -> user id
  epoch = new Map<string, number>(); // user id -> sign-out epoch
  private hash(p: string) {
    const salt = randomBytes(8).toString('hex');
    return salt + ':' + scryptSync(p, salt, 16).toString('hex');
  }
  private check(p: string, h: string) {
    const [salt, d] = h.split(':');
    return scryptSync(p, salt, 16).toString('hex') === d;
  }
  async createUser(a: { email: string; password: string; appMeta: Record<string, unknown>; userMeta: Record<string, unknown> }) {
    const id = randomUUID();
    await sql`insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values (${id}, ${a.email}, ${sql.json(a.appMeta as never)}, ${sql.json(a.userMeta as never)})`;
    this.passwords.set(a.email, this.hash(a.password));
    return { id };
  }
  async setPassword(userId: string, password: string) {
    const [u] = await sql`select email from auth.users where id = ${userId}`;
    this.passwords.set(u.email, this.hash(password));
  }
  private mint(userId: string): Session {
    const access = randomUUID();
    this.tokens.set(access, userId);
    const refresh = randomUUID();
    this.refreshTokens.set(refresh, userId);
    return { access_token: access, refresh_token: refresh, expires_in: 3600, user: { id: userId } };
  }
  async signInWithPassword(email: string, password: string) {
    const h = this.passwords.get(email);
    if (!h || !this.check(password, h)) return null;
    const [u] = await sql`select id from auth.users where email = ${email}`;
    return this.mint(u.id);
  }
  refreshTokens = new Map<string, string>(); // refresh token -> user id
  async refresh(rt: string) {
    const u = this.refreshTokens.get(rt);
    if (!u) return null;
    this.refreshTokens.delete(rt); // single use, like GoTrue
    return this.mint(u);
  }
  async sessionFor(userId: string) {
    return this.mint(userId);
  }
  async signOutAll(userId: string) {
    for (const [t, u] of this.tokens) if (u === userId) this.tokens.delete(t);
    for (const [t, u] of this.refreshTokens) if (u === userId) this.refreshTokens.delete(t);
  }
  async verifyToken(t: string) {
    return this.tokens.get(t) ?? null;
  }
}

/** Predictable authenticator: responses are plain objects carrying the challenge and counter. */
export const fakeWebAuthn: WebAuthnPort = {
  async registrationOptions() {
    return { options: {}, challenge: 'reg-' + randomUUID() };
  },
  async verifyRegistration({ response, expectedChallenge }) {
    const r = response as { challenge: string; credentialId: string };
    return r.challenge === expectedChallenge ? { id: r.credentialId, publicKey: 'pk-' + r.credentialId, counter: 0 } : null;
  },
  async authenticationOptions() {
    return { options: {}, challenge: 'auth-' + randomUUID() };
  },
  async verifyAuthentication({ response, expectedChallenge }) {
    const r = response as { challenge: string; counter: number };
    return r.challenge === expectedChallenge ? { newCounter: r.counter } : null;
  },
};

export function makeCtx(over: Partial<Ctx> = {}): Ctx & { auth: FakeAuth; clock: { t: number } } {
  const clock = { t: Date.parse('2026-12-17T10:00:00.000Z') };
  return {
    sql,
    auth: new FakeAuth(),
    now: () => new Date(clock.t),
    masterKey: crypto.getRandomValues(new Uint8Array(32)),
    webauthn: fakeWebAuthn,
    clock,
    ...over,
  } as Ctx & { auth: FakeAuth; clock: { t: number } };
}

export async function newDoctor(approved = true, email = `doc-${randomUUID()}@example.com`) {
  const id = randomUUID();
  await sql`insert into auth.users (id, email, raw_user_meta_data) values (${id}, ${email}, ${sql.json({ display_name: 'Dr ' + id.slice(0, 4) })})`;
  if (approved) await sql`update public.profiles set status = 'approved' where id = ${id}`;
  return id;
}

export async function newPatient(ctx: Ctx, name = 'مريض', phone?: string) {
  const code = randomPatientCode();
  const u = await ctx.auth.createUser({
    email: `${code.toLowerCase()}@patients.invalid`,
    password: '123456',
    appMeta: { kind: 'patient', patient_code: code, ...(phone ? { phone } : {}) },
    userMeta: { display_name: name },
  });
  return { id: u.id, code };
}

export async function grant(patientId: string, doctorId: string) {
  await sql`insert into public.grants (patient_id, doctor_id) values (${patientId}, ${doctorId})`;
}

/** Tamper helper: bypasses the append-only trigger the way a database admin could. */
export async function asAdmin<T>(fn: (tx: typeof sql) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    return fn(tx as unknown as typeof sql);
  })) as T;
}
