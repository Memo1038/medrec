import { Buffer } from 'node:buffer';
// Entry point of the single Supabase Edge Function "api" (Deno). Bundled by esbuild into one file.
import postgres from 'postgres';
import { handle } from './app.ts';
import { gotrue } from './gotrue.ts';
import { realWebAuthn } from './webauthn.ts';
import type { Ctx } from './ports.ts';

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Response | Promise<Response>): void };

const env = (k: string) => {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`missing env ${k}`);
  return v;
};

let ctx: Ctx | undefined;
function context(): Ctx {
  if (ctx) return ctx;
  const url = env('SUPABASE_URL');
  ctx = {
    sql: postgres(env('SUPABASE_DB_URL'), { prepare: false, max: 3, onnotice: () => {} }),
    auth: gotrue({ url, serviceKey: env('SUPABASE_SERVICE_ROLE_KEY'), anonKey: env('SUPABASE_ANON_KEY') }),
    now: () => new Date(),
    masterKey: new Uint8Array(Buffer.from(env('MASTER_KEY_HEX'), 'hex')),
    webauthn: realWebAuthn({ rpId: env('RP_ID'), rpName: 'سجل المريض', origin: env('APP_ORIGIN') }),
  };
  return ctx;
}

Deno.serve((req) => handle(context(), req));
