import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, errorText } from '../api.ts';
import { useSession } from '../auth.tsx';
import { ar } from '../i18n/ar.ts';
import { ErrorLine, Page } from '../components/Page.tsx';

/** The QR carries the patient code and the one-time code, nothing else. */
export const shareQrText = (patientCode: string, code: string) => `medrec:${patientCode}:${code}`;
export function parseShareQr(text: string): { patientCode: string; code: string } | null {
  const m = /^medrec:([A-HJ-NP-Z2-9]{8}):(\d{6})$/.exec(text.trim());
  return m ? { patientCode: m[1], code: m[2] } : null;
}

export function ShareCode() {
  const { profile } = useSession();
  const [grant, setGrant] = useState<{ code: string; expiresAt: number } | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const create = useCallback(async () => {
    setError(null);
    try {
      const r = await api<{ code: string; expiresAt: string }>('POST', 'grants/code', {});
      setGrant({ code: r.code, expiresAt: Date.parse(r.expiresAt) });
      setLeft(Math.max(0, Math.round((Date.parse(r.expiresAt) - Date.now()) / 1000)));
      const svg = await QRCode.toString(shareQrText(profile!.patientCode!, r.code), { type: 'svg', margin: 1 });
      setQr('data:image/svg+xml;utf8,' + encodeURIComponent(svg));
    } catch (e) {
      setError(errorText(e, ar.errors));
    }
  }, [profile]);
  useEffect(() => void create(), [create]);

  useEffect(() => {
    if (!grant) return;
    const tick = () => setLeft(Math.max(0, Math.round((grant.expiresAt - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [grant]);

  return (
    <Page title={ar.share.title} back="/patient">
      <p>{ar.share.hint}</p>
      <ErrorLine text={error} />
      {grant && qr && (
        <>
          <img className="qr" src={qr} alt={ar.share.qrAlt} />
          <p className="code" dir="ltr" data-testid="share-code">
            {grant.code}
          </p>
          <p>{left > 0 ? `${left} ${ar.share.secondsLeft}` : ar.share.expired}</p>
        </>
      )}
      <button className="big secondary" onClick={create}>
        {ar.share.newCode}
      </button>
    </Page>
  );
}
