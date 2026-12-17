import { Buffer } from 'node:buffer';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { WebAuthnPort } from './ports.ts';

const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const unb64u = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));

/** rpId is the page's host name (e.g. "user.github.io"); origin is where the app is served. */
export function realWebAuthn(opts: { rpId: string; rpName: string; origin: string }): WebAuthnPort {
  return {
    async registrationOptions({ userId, userName, existingCredentialIds }) {
      const options = await generateRegistrationOptions({
        rpName: opts.rpName,
        rpID: opts.rpId,
        userName,
        userID: new TextEncoder().encode(userId),
        attestationType: 'none',
        excludeCredentials: existingCredentialIds.map((id) => ({ id })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      return { options, challenge: options.challenge };
    },
    async verifyRegistration({ response, expectedChallenge }) {
      try {
        const v = await verifyRegistrationResponse({
          response: response as never,
          expectedChallenge,
          expectedOrigin: opts.origin,
          expectedRPID: opts.rpId,
          requireUserVerification: true,
        });
        if (!v.verified || !v.registrationInfo) return null;
        const c = v.registrationInfo.credential;
        return { id: c.id, publicKey: b64u(c.publicKey), counter: c.counter };
      } catch {
        return null;
      }
    },
    async authenticationOptions() {
      const options = await generateAuthenticationOptions({ rpID: opts.rpId, userVerification: 'required' });
      return { options, challenge: options.challenge };
    },
    async verifyAuthentication({ response, expectedChallenge, credential }) {
      try {
        const v = await verifyAuthenticationResponse({
          response: response as never,
          expectedChallenge,
          expectedOrigin: opts.origin,
          expectedRPID: opts.rpId,
          requireUserVerification: true,
          credential: { id: credential.id, publicKey: unb64u(credential.publicKey), counter: credential.counter },
        });
        return v.verified ? { newCounter: v.authenticationInfo.newCounter } : null;
      } catch {
        return null;
      }
    },
  };
}
