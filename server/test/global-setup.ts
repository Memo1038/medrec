import postgres from 'postgres';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
export const DB_HOST = process.env.PGHOST ?? '/tmp/pgdata';
export const DB_PORT = Number(process.env.PGPORT ?? 54329);
export const DB_NAME = 'server_test';

export default async function setup() {
  const admin = postgres({ host: DB_HOST, port: DB_PORT, user: 'postgres', database: 'postgres', onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${DB_NAME}`);
  await admin.unsafe(`create database ${DB_NAME}`);
  await admin.end();
  const db = postgres({ host: DB_HOST, port: DB_PORT, user: 'postgres', database: DB_NAME, onnotice: () => {} });
  for (const f of ['../../supabase/tests/shim.sql', '../../supabase/migrations/0001_schema.sql', '../../supabase/migrations/0002_challenges.sql']) {
    await db.unsafe(readFileSync(resolve(here, f), 'utf8'));
  }
  await db.end();
}
