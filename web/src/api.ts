export class ApiError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}

export interface Session {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: { id: string };
}

const KEY = 'medrec.session';

export function readSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}
export function storeSession(s: Session | null) {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: the session simply lives until the page closes */
  }
}

export const API_URL: string = (import.meta.env?.VITE_API_URL as string | undefined) ?? '/api';

async function raw(method: string, path: string, body: unknown, token?: string): Promise<Response> {
  try {
    return await fetch(`${API_URL}/${path}`, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network');
  }
}

let refreshing: Promise<Session | null> | null = null;
/** One refresh at a time: refresh tokens are single use. */
function refreshSession(): Promise<Session | null> {
  refreshing ??= (async () => {
    const cur = readSession();
    if (!cur) return null;
    const res = await raw('POST', 'refresh', { refreshToken: cur.refresh_token });
    if (!res.ok) {
      if (res.status === 401) storeSession(null);
      return null;
    }
    const { session } = (await res.json()) as { session: Session };
    storeSession(session);
    return session;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

export const onSignedOut = { handlers: new Set<() => void>() };

export async function api<T = unknown>(method: 'GET' | 'POST', path: string, body?: unknown, opts: { auth?: boolean } = {}): Promise<T> {
  const auth = opts.auth ?? true;
  let res = await raw(method, path, body, auth ? readSession()?.access_token : undefined);
  if (res.status === 401 && auth && readSession()) {
    const fresh = await refreshSession();
    if (fresh) res = await raw(method, path, body, fresh.access_token);
    else onSignedOut.handlers.forEach((h) => h());
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string } | null)?.error ?? 'generic');
  return data as T;
}

export const errorText = (e: unknown, table: Record<string, string>) =>
  e instanceof ApiError ? (e.status === 429 ? table.locked : table[e.code] ?? table.generic) : table.generic;
