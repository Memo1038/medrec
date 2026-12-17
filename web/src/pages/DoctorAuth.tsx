import { useState } from 'react';
import { api, errorText, type Session } from '../api.ts';
import { useSession } from '../auth.tsx';
import { ar } from '../i18n/ar.ts';
import { go } from '../router.ts';
import { ErrorLine, Page } from '../components/Page.tsx';

export function DoctorAuth() {
  const { signIn } = useSession();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [requested, setRequested] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'signup') {
        await api('POST', 'doctor/signup', { email, password, displayName: name }, { auth: false });
        setRequested(true);
      } else {
        const r = await api<{ session: Session }>('POST', 'doctor/login', { email, password }, { auth: false });
        const p = await signIn(r.session);
        go(p?.role === 'doctor' && p.status === 'approved' ? '/doctor' : p ? '/pending' : '/login');
      }
    } catch (err) {
      setError(errorText(err, ar.errors));
    } finally {
      setBusy(false);
    }
  }

  if (requested) {
    return (
      <Page title={ar.doctor.title} back="/login">
        <p>{ar.doctor.requested}</p>
      </Page>
    );
  }

  return (
    <Page title={ar.doctor.title} back="/login">
      <form onSubmit={submit}>
        {mode === 'signup' && (
          <label>
            {ar.doctor.name}
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        <label>
          {ar.doctor.email}
          <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" dir="ltr" autoComplete="username" />
        </label>
        <label>
          {ar.doctor.password}
          <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" dir="ltr" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} />
        </label>
        <ErrorLine text={error} />
        <button className="big primary" disabled={busy}>
          {mode === 'signup' ? ar.doctor.signup : ar.doctor.signin}
        </button>
      </form>
      <button className="link" onClick={() => setMode(mode === 'signup' ? 'signin' : 'signup')}>
        {mode === 'signup' ? ar.doctor.toSignin : ar.doctor.toSignup}
      </button>
    </Page>
  );
}

export function Pending() {
  const { signOut } = useSession();
  return (
    <Page title={ar.doctor.pendingTitle}>
      <p>{ar.doctor.pendingBody}</p>
      <button className="big secondary" onClick={signOut}>
        {ar.signOut}
      </button>
    </Page>
  );
}
