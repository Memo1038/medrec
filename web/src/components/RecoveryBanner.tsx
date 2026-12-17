import { useCallback, useEffect, useState } from 'react';
import { api, errorText } from '../api.ts';
import type { Profile } from '../auth.tsx';
import type { Banner } from '../types.ts';
import { ar } from '../i18n/ar.ts';
import { ErrorLine } from './Page.tsx';

const when = (iso: string) => new Date(iso).toLocaleString('ar-EG');

/** Open recovery requests that concern me: my own (cancel), or someone I am a trusted contact / doctor for (approve or cancel). */
export function RecoveryBanner({ me }: { me: Profile }) {
  const [data, setData] = useState<Banner | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<Banner>('GET', 'banner'));
    } catch {
      /* the banner is a convenience; the page works without it */
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function act(path: string, requestId: string) {
    setError(null);
    try {
      await api('POST', path, { requestId });
      await load();
    } catch (e) {
      setError(errorText(e, ar.errors));
    }
  }

  if (!data || data.recoveries.length === 0) return null;
  return (
    <>
      {data.recoveries.map((r) => {
        const mine = r.patientId === me.id;
        return (
          <div key={r.requestId} className="banner" role="region" aria-label={ar.recovery.bannerTitle}>
            <strong>{ar.recovery.bannerTitle}</strong>
            <p>
              {ar.recovery.bannerFor} {mine ? ar.patient.home : r.displayName ?? ''}
            </p>
            {r.eligibleAt && (
              <p>
                {ar.recovery.waiting} {when(r.eligibleAt)}
              </p>
            )}
            <div className="row">
              {!mine && (
                <button className="small" onClick={() => act(me.role === 'doctor' ? 'recovery/approve-doctor' : 'recovery/approve-contact', r.requestId)}>
                  {ar.recovery.approve}
                </button>
              )}
              <button className="small" onClick={() => act('recovery/cancel', r.requestId)}>
                {ar.recovery.cancelRequest}
              </button>
            </div>
          </div>
        );
      })}
      <ErrorLine text={error} />
    </>
  );
}
