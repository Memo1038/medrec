import { Buffer } from 'node:buffer';

const enc = new TextEncoder();
const dec = new TextDecoder();

async function key(raw: Uint8Array): Promise<CryptoKey> {
  if (raw.length !== 32) throw new Error('master key must be 32 bytes');
  return crypto.subtle.importKey('raw', new Uint8Array(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** AES-256-GCM. Output = 12-byte IV || ciphertext+tag. `aad` binds the blob to its row. */
export async function encrypt(masterKey: Uint8Array, aad: string, plain: string): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, await key(masterKey), enc.encode(plain)),
  );
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}

export async function decrypt(masterKey: Uint8Array, aad: string, blob: Uint8Array): Promise<string> {
  const b = new Uint8Array(blob);
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b.slice(0, 12), additionalData: enc.encode(aad) },
    await key(masterKey),
    b.slice(12),
  );
  return dec.decode(pt);
}

export const eventAad = (patientId: string, seq: number) => `${patientId}:${seq}`;

export async function sha256Hex(s: string): Promise<string> {
  return Buffer.from(await crypto.subtle.digest('SHA-256', enc.encode(s))).toString('hex');
}

export function randomDigits(n: number): string {
  let out = '';
  while (out.length < n) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0];
    if (b < 250) out += String(b % 10); // rejection sampling, no modulo bias
  }
  return out;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 symbols, no I or O
export function randomPatientCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => CODE_ALPHABET[b % 32]).join('');
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
