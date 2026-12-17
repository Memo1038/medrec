import type postgres from 'postgres';

export type Sql = postgres.Sql<{}>;

export interface Session {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: { id: string };
}

/** What the server needs from the auth service (Supabase GoTrue in production). */
export interface AuthAdmin {
  createUser(a: {
    email: string;
    password: string;
    appMeta: Record<string, unknown>;
    userMeta: Record<string, unknown>;
  }): Promise<{ id: string }>;
  setPassword(userId: string, password: string): Promise<void>;
  signInWithPassword(email: string, password: string): Promise<Session | null>;
  /** Trades a refresh token for a new session (the device stays signed in). */
  refresh(refreshToken: string): Promise<Session | null>;
  /** A fresh session for a user whose identity was already proven (passkey). */
  sessionFor(userId: string): Promise<Session>;
  signOutAll(userId: string): Promise<void>;
  /** Returns the user id for a valid access token, else null. */
  verifyToken(accessToken: string): Promise<string | null>;
}

export interface PasskeyCredential {
  id: string;
  publicKey: string;
  counter: number;
}

/** WebAuthn operations; the real implementation wraps @simplewebauthn/server. */
export interface WebAuthnPort {
  registrationOptions(a: { userId: string; userName: string; existingCredentialIds: string[] }): Promise<{ options: unknown; challenge: string }>;
  verifyRegistration(a: { response: unknown; expectedChallenge: string }): Promise<PasskeyCredential | null>;
  authenticationOptions(): Promise<{ options: unknown; challenge: string }>;
  verifyAuthentication(a: { response: unknown; expectedChallenge: string; credential: PasskeyCredential }): Promise<{ newCounter: number } | null>;
}

export interface Ctx {
  sql: Sql;
  auth: AuthAdmin;
  now: () => Date;
  masterKey: Uint8Array; // 32 bytes
  webauthn: WebAuthnPort;
}

export const syntheticEmail = (patientCode: string) => `${patientCode.toLowerCase()}@patients.invalid`;
