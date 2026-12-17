import { useState } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import { api, errorText, type Session } from '../api.ts';
import { useSession } from '../auth.tsx';
import { ar } from '../i18n/ar.ts';
import { go } from '../router.ts';
import { ErrorLine, Page } from '../components/Page.tsx';

export const passkeysAvailable = () => typeof window !== 'undefined' && 'PublicKeyCredential' in window;

export function Login() {
  const { signIn } = useSession();
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function finish(session: Session) {
    const p = await signIn(session);
    go(p?.role === 'doctor' ? '/doctor' : '/patient');
  }

  async function withPin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ session: Session }>('POST', 'login', { patientCode: code.trim(), pin }, { auth: false });
      await finish(r.session);
    } catch (err) {
      setError(errorText(err, ar.errors));
    } finally {
      setBusy(false);
    }
  }

  async function withPasskey() {
    setBusy(true);
    setError(null);
    try {
      const o = await api<{ challengeId: string; options: never }>('POST', 'passkey/login-options', {}, { auth: false });
      const response = await startAuthentication({ optionsJSON: o.options });
      const r = await api<{ session: Session }>(
        'POST',
        'passkey/login-finish',
        { challengeId: o.challengeId, credentialId: response.id, response },
        { auth: false },
      );
      await finish(r.session);
    } catch (err) {
      setError(errorText(err, ar.errors));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page title={ar.login.title}>
      {passkeysAvailable() && (
        <button className="big primary" onClick={withPasskey} disabled={busy}>
          {ar.login.passkey}
        </button>
      )}
      <form onSubmit={withPin}>
        <label>
          {ar.login.code}
          <input value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" autoComplete="username" dir="ltr" />
        </label>
        <label>
          {ar.login.pin}
          <input value={pin} onChange={(e) => setPin(e.target.value)} inputMode="numeric" type="password" maxLength={6} autoComplete="current-password" dir="ltr" />
        </label>
        <ErrorLine text={error} />
        <button className="big primary" disabled={busy}>
          {ar.login.submit}
        </button>
      </form>
      <button className="link" onClick={() => go('/register')}>
        {ar.login.newPatient}
      </button>
      <button className="link" onClick={() => go('/recover')}>
        {ar.login.forgot}
      </button>
      <button className="link" onClick={() => go('/doctor-login')}>
        {ar.login.doctor}
      </button>
    </Page>
  );
}
