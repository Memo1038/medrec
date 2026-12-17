import { useCallback, useEffect, useState } from 'react';
import { api, errorText } from '../api.ts';
import { ar } from '../i18n/ar.ts';
import type { Banner } from '../types.ts';
import { ErrorLine, Page } from '../components/Page.tsx';

interface Contact {
  contactId: string;
  displayName: string | null;
  patientCode: string;
  status: string;
}

export function TrustedContacts() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [invites, setInvites] = useState<Banner['contactInvites']>([]);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [c, b] = await Promise.all([api<{ contacts: Contact[] }>('GET', 'contacts'), api<Banner>('GET', 'banner')]);
      setContacts(c.contacts);
      setInvites(b.contactInvites);
    } catch (e) {
      setError(errorText(e, ar.errors));
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function run(path: string, body: unknown) {
    setError(null);
    try {
      await api('POST', path, body);
      await load();
    } catch (e) {
      setError(errorText(e, ar.errors));
    }
  }

  return (
    <Page title={ar.contacts.title} back="/patient">
      <p>{ar.contacts.hint}</p>
      <ErrorLine text={error} />

      {invites.length > 0 && <h2>{ar.contacts.invites}</h2>}
      {invites.map((i) => (
        <div className="card" key={i.patientId}>
          {i.displayName}
          <div className="row">
            <button className="small" onClick={() => run('contacts/respond', { patientId: i.patientId, accept: true })}>
              {ar.contacts.accept}
            </button>
            <button className="small" onClick={() => run('contacts/respond', { patientId: i.patientId, accept: false })}>
              {ar.contacts.decline}
            </button>
          </div>
        </div>
      ))}

      {contacts.map((c) => (
        <div className="card" key={c.contactId}>
          <div>{c.displayName}</div>
          <div dir="ltr">{c.patientCode}</div>
          <div>{ar.contacts.status[c.status] ?? c.status}</div>
          <button className="small" onClick={() => run('contacts/revoke', { contactId: c.contactId })}>
            {ar.contacts.revoke}
          </button>
        </div>
      ))}

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await run('contacts/add', { contactPatientCode: code });
          setCode('');
        }}
      >
        <label>
          {ar.contacts.addByCode}
          <input value={code} onChange={(e) => setCode(e.target.value)} dir="ltr" autoCapitalize="characters" />
        </label>
        <button className="big primary">{ar.contacts.add}</button>
      </form>
    </Page>
  );
}
