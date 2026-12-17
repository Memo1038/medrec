import type { AuthAdmin, Session } from './ports.ts';

/** Supabase Auth (GoTrue) over plain fetch, so it runs unchanged in Node and Deno. */
export function gotrue(opts: { url: string; serviceKey: string; anonKey: string }): AuthAdmin {
  const base = opts.url.replace(/\/$/, '') + '/auth/v1';
  const admin = { apikey: opts.serviceKey, authorization: `Bearer ${opts.serviceKey}`, 'content-type': 'application/json' };

  async function token(grant: string, body: unknown): Promise<Session | null> {
    const r = await fetch(`${base}/token?grant_type=${grant}`, {
      method: 'POST',
      headers: { apikey: opts.anonKey, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (r.status === 400 || r.status === 401 || r.status === 422) return null;
    if (!r.ok) throw new Error(`auth token ${r.status}`);
    return (await r.json()) as Session;
  }

  return {
    async createUser(a) {
      const r = await fetch(`${base}/admin/users`, {
        method: 'POST',
        headers: admin,
        body: JSON.stringify({ email: a.email, password: a.password, email_confirm: true, app_metadata: a.appMeta, user_metadata: a.userMeta }),
      });
      if (!r.ok) throw new Error(`createUser ${r.status}`);
      return { id: ((await r.json()) as { id: string }).id };
    },
    async setPassword(userId, password) {
      const r = await fetch(`${base}/admin/users/${userId}`, { method: 'PUT', headers: admin, body: JSON.stringify({ password }) });
      if (!r.ok) throw new Error(`setPassword ${r.status}`);
    },
    signInWithPassword: (email, password) => token('password', { email, password }),
    refresh: (refresh_token) => token('refresh_token', { refresh_token }),
    async sessionFor(userId) {
      // Server-side token exchange for an identity already proven (passkey): mint a one-time
      // magic-link token for the user, then redeem it. Neither value leaves the server.
      const u = (await (await fetch(`${base}/admin/users/${userId}`, { headers: admin })).json()) as { email: string };
      const g = await fetch(`${base}/admin/generate_link`, {
        method: 'POST',
        headers: admin,
        body: JSON.stringify({ type: 'magiclink', email: u.email }),
      });
      if (!g.ok) throw new Error(`generate_link ${g.status}`);
      const { email_otp } = (await g.json()) as { email_otp: string };
      const r = await fetch(`${base}/verify`, {
        method: 'POST',
        headers: { apikey: opts.anonKey, 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'magiclink', email: u.email, token: email_otp }),
      });
      if (!r.ok) throw new Error(`verify ${r.status}`);
      return (await r.json()) as Session;
    },
    async signOutAll(userId) {
      // GoTrue revokes sessions by the user's own token: mint one, then log out globally.
      const sess = await this.sessionFor(userId);
      const r = await fetch(`${base}/logout?scope=global`, {
        method: 'POST',
        headers: { apikey: opts.anonKey, authorization: `Bearer ${sess.access_token}` },
      });
      if (!r.ok && r.status !== 204) throw new Error(`signOutAll ${r.status}`);
    },
    async verifyToken(accessToken) {
      const r = await fetch(`${base}/user`, { headers: { apikey: opts.anonKey, authorization: `Bearer ${accessToken}` } });
      if (!r.ok) return null;
      return ((await r.json()) as { id: string }).id;
    },
  };
}
