import { useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import { api, errorText } from '../api.ts';
import { useSession } from '../auth.tsx';
import { ar } from '../i18n/ar.ts';
import { ErrorLine, Page } from '../components/Page.tsx';
import { passkeysAvailable } from './Login.tsx';

export function DeviceSettings() {
  const { signOut } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [passkeyOn, setPasskeyOn] = useState(false);

  async function enablePasskey() {
    setError(null);
    try {
      const o = await api<{ challengeId: string; options: never }>('POST', 'passkey/register-options', {});
      const response = await startRegistration({ optionsJSON: o.options });
      await api('POST', 'passkey/register-finish', { challengeId: o.challengeId, response });
      setPasskeyOn(true);
    } catch (e) {
      setError(errorText(e, ar.errors));
    }
  }

  async function signOutEverywhere() {
    setError(null);
    try {
      await api('POST', 'sign-out-all', {});
      signOut();
    } catch (e) {
      setError(errorText(e, ar.errors));
    }
  }

  return (
    <Page title={ar.device.title} back="/patient">
      <ErrorLine text={error} />
      {passkeysAvailable() ? (
        passkeyOn ? (
          <p className="ok">{ar.device.passkeyOn}</p>
        ) : (
          <button className="big primary" onClick={enablePasskey}>
            {ar.device.enablePasskey}
          </button>
        )
      ) : (
        <p>{ar.device.passkeyUnsupported}</p>
      )}
      <button className="big danger" onClick={signOutEverywhere}>
        {ar.device.signOutAll}
      </button>
    </Page>
  );
}
