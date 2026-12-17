import { useState } from 'react';
import { api, errorText, type Session } from '../api.ts';
import { useSession } from '../auth.tsx';
import { ar } from '../i18n/ar.ts';
import { go } from '../router.ts';
import { CardImage } from '../components/CardImage.tsx';
import { ErrorLine, Page } from '../components/Page.tsx';

export function RegisterPatient() {
  const { signIn } = useSession();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ patientCode: string; session: Session } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ patientCode: string; session: Session }>('POST', 'register', { displayName: name, phone: phone || undefined, pin }, { auth: false });
      setDone({ patientCode: r.patientCode, session: r.session });
    } catch (err) {
      setError(errorText(err, ar.errors));
    } finally {
      setBusy(false);
    }
  }

  // The code is shown once, here. Signing in only happens when the person presses continue.
  if (done) {
    return (
      <Page title={ar.register.done}>
        <p>{ar.register.yourCode}</p>
        <p className="code" dir="ltr" data-testid="patient-code">
          {done.patientCode}
        </p>
        <p>{ar.register.keepCode}</p>
        <CardImage patientCode={done.patientCode} name={name} />
        <button
          className="big primary"
          onClick={async () => {
            await signIn(done.session);
            go('/patient');
          }}
        >
          {ar.register.continue}
        </button>
      </Page>
    );
  }

  return (
    <Page title={ar.register.title} back="/login">
      <form onSubmit={submit}>
        <label>
          {ar.register.name}
          <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        </label>
        <label>
          {ar.register.phone}
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" dir="ltr" autoComplete="tel" />
        </label>
        <label>
          {ar.register.pin}
          <input value={pin} onChange={(e) => setPin(e.target.value)} inputMode="numeric" type="password" maxLength={6} dir="ltr" autoComplete="new-password" />
        </label>
        <ErrorLine text={error} />
        <button className="big primary" disabled={busy}>
          {ar.register.submit}
        </button>
      </form>
    </Page>
  );
}
