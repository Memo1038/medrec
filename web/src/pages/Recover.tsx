import { useCallback, useEffect, useState } from 'react';
import { api, errorText, type Session } from '../api.ts';
import { useSession } from '../auth.tsx';
import { ar } from '../i18n/ar.ts';
import { go } from '../router.ts';
import { ErrorLine, Page } from '../components/Page.tsx';

const KEY = 'medrec.recovery';
interface Stored {
  requestId: string;
  secret: string;
}
const read = (): Stored | null => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
};
const write = (v: Stored | null) => {
  try {
    if (v) localStorage.setItem(KEY, JSON.stringify(v));
    else localStorage.removeItem(KEY);
  } catch {
    /* kept in memory only */
  }
};

interface Status {
  status: string;
  eligibleAt: string | null;
}

export function Recover() {
  const [req, setReq] = useState<Stored | null>(read);
  const [fresh, setFresh] = useState(false);
  return req ? (
    <StatusView req={req} fresh={fresh} reset={() => (write(null), setReq(null), setFresh(false))} />
  ) : (
    <RequestView
      onSent={(r) => {
        write(r);
        setFresh(true);
        setReq(r);
      }}
    />
  );
}

function RequestView({ onSent }: { onSent: (r: Stored) => void }) {
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Page title={ar.recovery.title} back="/login">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          try {
            onSent(await api<Stored>('POST', 'recovery/request', { phone }, { auth: false }));
          } catch (err) {
            setError(errorText(err, ar.errors));
          }
        }}
      >
        <label>
          {ar.recovery.phone}
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" dir="ltr" />
        </label>
        <ErrorLine text={error} />
        <button className="big primary">{ar.recovery.request}</button>
      </form>
    </Page>
  );
}

function StatusView({ req, fresh, reset }: { req: Stored; fresh: boolean; reset: () => void }) {
  const { signIn } = useSession();
  const [st, setSt] = useState<Status | null>(null);
  const [patientCode, setPatientCode] = useState('');
  const [newPin, setNewPin] = useState('');
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setSt(await api<Status>('POST', 'recovery/status', req, { auth: false }));
    } catch (e) {
      setError(errorText(e, ar.errors));
    }
  }, [req]);
  useEffect(() => void refresh(), [refresh]);

  const eligible = st?.status === 'approved' && st.eligibleAt && Date.parse(st.eligibleAt) <= Date.now();

  return (
    <Page title={ar.recovery.title} back="/login">
      {fresh && <p>{ar.recovery.sent}</p>}
      <p>
        {ar.recovery.status}:{' '}
        {st ? (st.status === 'approved' ? (eligible ? ar.recovery.approved : ar.recovery.approvedWaiting) : (ar.recovery as Record<string, string>)[st.status] ?? st.status) : '…'}
      </p>
      <ErrorLine text={error} />

      {st?.status === 'pending' && (
        <>
          <p>{ar.recovery.viaContact}</p>
          <p>{ar.recovery.viaWait}</p>
          <label>
            {ar.login.code}
            <input value={patientCode} onChange={(e) => setPatientCode(e.target.value)} dir="ltr" autoCapitalize="characters" />
          </label>
          <button
            className="big secondary"
            onClick={async () => {
              setError(null);
              try {
                setSt(await api<Status>('POST', 'recovery/start', { ...req, patientCode }, { auth: false }));
              } catch (e) {
                setError(errorText(e, ar.errors));
              }
            }}
          >
            {ar.recovery.startWait}
          </button>
        </>
      )}

      {st?.status === 'approved' && !eligible && st.eligibleAt && (
        <p>
          {ar.recovery.waiting} {new Date(st.eligibleAt).toLocaleString('ar-EG')}
        </p>
      )}

      {eligible && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            try {
              const r = await api<{ session: Session }>('POST', 'recovery/complete', { ...req, newPin }, { auth: false });
              write(null);
              await signIn(r.session);
              go('/patient');
            } catch (err) {
              setError(errorText(err, ar.errors));
            }
          }}
        >
          <label>
            {ar.recovery.newPin}
            <input value={newPin} onChange={(e) => setNewPin(e.target.value)} inputMode="numeric" type="password" maxLength={6} dir="ltr" autoComplete="new-password" />
          </label>
          <button className="big primary">{ar.recovery.complete}</button>
        </form>
      )}

      {st && ['cancelled', 'expired', 'completed'].includes(st.status) && (
        <button className="big secondary" onClick={reset}>
          {ar.recovery.request}
        </button>
      )}
      <button className="big secondary" onClick={refresh}>
        {ar.recovery.refresh}
      </button>
    </Page>
  );
}
