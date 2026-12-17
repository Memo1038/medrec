import { HttpError } from './errors.ts';
import { getProfile } from './access.ts';
import { appendEvent, readEvents } from './events.ts';
import { createGrantCode, listDoctors, listPatients, redeemGrantCode, revokeGrant } from './grants.ts';
import { verifyPatient } from './anchoring.ts';
import * as id from './identity.ts';
import type { Ctx } from './ports.ts';

type Body = Record<string, any>;
interface Route {
  method: 'GET' | 'POST';
  auth: boolean;
  run: (ctx: Ctx, a: { userId: string; body: Body; query: URLSearchParams }) => Promise<unknown>;
}

const pub = (run: Route['run']): Route => ({ method: 'POST', auth: false, run });
const post = (run: Route['run']): Route => ({ method: 'POST', auth: true, run });
const get = (run: Route['run']): Route => ({ method: 'GET', auth: true, run });

export const routes: Record<string, Route> = {
  // public
  register: pub((c, { body }) => id.registerPatient(c, body as never)),
  login: pub(async (c, { body }) => ({ session: await id.loginPatient(c, body as never) })),
  'passkey/login-options': pub((c) => id.passkeyLoginOptions(c)),
  'passkey/login-finish': pub(async (c, { body }) => ({ session: await id.passkeyLoginFinish(c, body as never) })),
  'doctor/signup': pub((c, { body }) => id.doctorSignup(c, body as never)),
  'doctor/login': pub(async (c, { body }) => ({ session: await id.doctorLogin(c, body as never) })),
  refresh: pub(async (c, { body }) => ({ session: await id.refreshSession(c, body as never) })),
  'recovery/request': pub((c, { body }) => id.requestRecovery(c, body as never)),
  'recovery/status': pub((c, { body }) => id.recoveryStatus(c, body as never)),
  'recovery/start': pub((c, { body }) => id.startDelayedRecovery(c, body as never)),
  'recovery/complete': pub(async (c, { body }) => ({ session: await id.completeRecovery(c, body as never) })),

  // signed in
  me: get(async (c, { userId }) => {
    const p = await getProfile(c, userId);
    if (!p) throw new HttpError(404, 'not_found');
    return p;
  }),
  'sign-out-all': post((c, { userId }) => id.signOutAll(c, userId)),
  'passkey/register-options': post((c, { userId }) => id.passkeyRegisterOptions(c, userId)),
  'passkey/register-finish': post((c, { userId, body }) => id.passkeyRegisterFinish(c, userId, body as never)),
  banner: get((c, { userId }) => id.recoveryBanner(c, userId)),

  events: {
    method: 'POST',
    auth: true,
    run: (c, { userId, body }) => appendEvent(c, userId, body as never),
  },
  'events/list': get(async (c, { userId, query }) => ({ events: await readEvents(c, userId, query.get('patientId') ?? '') })),
  verify: get((c, { userId, query }) => verifyPatient(c, userId, query.get('patientId') ?? '')),

  'grants/code': post((c, { userId }) => createGrantCode(c, userId)),
  'grants/redeem': post((c, { userId, body }) => redeemGrantCode(c, userId, body as never)),
  'grants/revoke': post((c, { userId, body }) => revokeGrant(c, userId, body as never)),
  patients: get(async (c, { userId }) => ({ patients: await listPatients(c, userId) })),
  doctors: get(async (c, { userId }) => ({ doctors: await listDoctors(c, userId) })),

  contacts: get(async (c, { userId }) => ({ contacts: await id.listTrustedContacts(c, userId) })),
  'contacts/add': post((c, { userId, body }) => id.addTrustedContact(c, userId, body as never)),
  'contacts/respond': post((c, { userId, body }) => id.respondTrustedContact(c, userId, body as never)),
  'contacts/revoke': post((c, { userId, body }) => id.revokeTrustedContact(c, userId, body as never)),
  'recovery/approve-contact': post((c, { userId, body }) => id.approveRecoveryByContact(c, userId, body as never)),
  'recovery/approve-doctor': post((c, { userId, body }) => id.approveRecoveryByDoctor(c, userId, body as never)),
  'recovery/cancel': post((c, { userId, body }) => id.cancelRecovery(c, userId, body as never)),
};

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

/** The route name is everything after the last "/api/" segment (works behind /functions/v1/). */
function routeName(url: URL): string {
  const p = url.pathname.replace(/\/+$/, '');
  const i = p.lastIndexOf('/api/');
  return i >= 0 ? p.slice(i + 5) : '';
}

export async function handle(ctx: Ctx, req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  try {
    const url = new URL(req.url);
    let name = routeName(url);
    // GET /events?patientId=… lists; POST /events appends.
    if (name === 'events' && req.method === 'GET') name = 'events/list';
    const route = routes[name];
    if (!route) throw new HttpError(404, 'not_found');
    if (req.method !== route.method) throw new HttpError(405, 'method_not_allowed');

    let userId = '';
    if (route.auth) {
      const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '');
      const uid = m ? await ctx.auth.verifyToken(m[1]) : null;
      if (!uid) throw new HttpError(401, 'unauthorized');
      userId = uid;
    }
    let body: Body = {};
    if (req.method === 'POST') {
      const text = await req.text();
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          throw new HttpError(400, 'bad_json');
        }
        if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'bad_json');
      }
    }
    return json(200, await route.run(ctx, { userId, body, query: url.searchParams }));
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: e.code });
    if ((e as { code?: string })?.code === '22P02') return json(400, { error: 'bad_request' }); // malformed uuid etc.
    console.error('unhandled', e instanceof Error ? e.message : e);
    return json(500, { error: 'internal' });
  }
}
