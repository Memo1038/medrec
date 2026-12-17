import { useState } from 'react';
import { api, errorText } from '../api.ts';
import { ar } from '../i18n/ar.ts';

type Result = { ok: true; anchoredDays: number; pendingEvents: number } | { ok: false; firstBadSeq?: number; anchorMismatchDay?: number };

export function VerifyButton({ patientId }: { patientId: string }) {
  const [res, setRes] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setRes(await api<Result>('GET', `verify?patientId=${encodeURIComponent(patientId)}`));
    } catch (e) {
      setRes(null);
      setError(errorText(e, ar.errors));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <button className="big secondary" onClick={run} disabled={busy}>
        {ar.verify.button}
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {res?.ok && (
        <div>
          <p className="ok">✔ {ar.verify.ok}</p>
          <p>
            {ar.verify.anchored} {res.anchoredDays}
          </p>
          <p>
            {ar.verify.pending} {res.pendingEvents}
          </p>
        </div>
      )}
      {res && !res.ok && (
        <p role="alert" className="error">
          ✘ {res.firstBadSeq !== undefined ? `${ar.verify.badAt} ${res.firstBadSeq}` : `${ar.verify.badDay} ${res.anchorMismatchDay}`}
        </p>
      )}
    </div>
  );
}
