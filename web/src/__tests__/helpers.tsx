import { vi } from 'vitest';

type Handler = (body: any, headers: Headers) => { status?: number; body: unknown };
export type { Handler };
export function mockApi(routes: Record<string, Handler>) {
  const calls: { method: string; path: string; body: any }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const path = String(url).replace(/^.*\/api\//, '');
      const method = init.method ?? 'GET';
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      const h = routes[`${method} ${path}`] ?? routes[`${method} ${path.split('?')[0]}`];
      if (!h) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
      const r = h(body, new Headers(init.headers));
      return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
    }),
  );
  return calls;
}

export const session = (id = 'u1') => ({ access_token: 'tok-' + id, refresh_token: 'ref-' + id, expires_in: 3600, user: { id } });
export const patientMe = { id: 'u1', role: 'patient', status: 'approved', displayName: 'أحمد', patientCode: 'ABCD2345' };
export const doctorMe = (status = 'approved') => ({ id: 'd1', role: 'doctor', status, displayName: 'د. سمير', patientCode: null });

export const ev = (seq: number, type: string, payload: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => ({
  event: { seq, type, patientId: 'u1', authorId: type === 'dose_log' ? 'u1' : 'd1', authorRole: type === 'dose_log' ? 'patient' : 'doctor', supersedes: null, createdAt: `2026-12-${String(10 + seq).padStart(2, '0')}T09:00:00.000Z`, prevHash: '', payload, ...over },
  hash: 'h' + seq,
  payload,
  corrupt: false,
});
