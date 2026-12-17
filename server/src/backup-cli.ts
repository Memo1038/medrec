// Weekly job (GitHub Actions): export the encrypted event log and anchors as gzip NDJSON.
import postgres from 'postgres';
import { gzipSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const url = process.env.SUPABASE_DB_URL;
if (!url) throw new Error('missing env SUPABASE_DB_URL');
const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });

const events = await sql`select patient_id, seq, author_id, author_role, type, ciphertext, supersedes, created_at, day, prev_hash, hash
                          from public.events order by patient_id, seq`;
const anchors = await sql`select day, root, tx_hash from public.anchors order by day`;
const profiles = await sql`select id, role, status, display_name, patient_code, phone, created_at from public.profiles order by created_at`;
const grants = await sql`select patient_id, doctor_id, created_at, revoked_at from public.grants order by created_at`;
await sql.end();

const lines = [
  ...events.map((e) => JSON.stringify({ t: 'event', ...e, ciphertext: Buffer.from(e.ciphertext).toString('base64') })),
  ...anchors.map((a) => JSON.stringify({ t: 'anchor', ...a })),
  ...profiles.map((p) => JSON.stringify({ t: 'profile', ...p })),
  ...grants.map((g) => JSON.stringify({ t: 'grant', ...g })),
];
mkdirSync('backup', { recursive: true });
writeFileSync('backup/medrec-backup.ndjson.gz', gzipSync(lines.join('\n') + '\n'));
console.log(`exported ${events.length} events, ${anchors.length} anchors, ${profiles.length} profiles, ${grants.length} grants`);
