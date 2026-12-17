import { useCallback, useEffect, useState } from 'react';
import { api, errorText } from '../api.ts';
import { useSession } from '../auth.tsx';
import { ar } from '../i18n/ar.ts';
import { go } from '../router.ts';
import type { StoredEvent } from '../types.ts';
import { ErrorLine, Page } from '../components/Page.tsx';
import { RecoveryBanner } from '../components/RecoveryBanner.tsx';
import { LogDose } from './Forms.tsx';
import { Timeline } from './Timeline.tsx';
import { VerifyButton } from './VerifyButton.tsx';

interface Doctor {
  doctorId: string;
  displayName: string | null;
  since: string;
}

export function PatientHome() {
  const { profile, signOut } = useSession();
  const me = profile!;
  const [events, setEvents] = useState<StoredEvent[] | null>(null);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dosing, setDosing] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const [ev, dr] = await Promise.all([
        api<{ events: StoredEvent[] }>('GET', `events?patientId=${me.id}`),
        api<{ doctors: Doctor[] }>('GET', 'doctors'),
      ]);
      setEvents(ev.events);
      setDoctors(dr.doctors);
    } catch (e) {
      setError(errorText(e, ar.errors));
    }
  }, [me.id]);
  useEffect(() => void load(), [load]);

  async function revoke(doctorId: string) {
    try {
      await api('POST', 'grants/revoke', { doctorId });
      await load();
    } catch (e) {
      setError(errorText(e, ar.errors));
    }
  }

  return (
    <Page title={ar.patient.home}>
      <p>
        {me.displayName} · {ar.patient.yourCode} <span dir="ltr">{me.patientCode}</span>
      </p>
      <RecoveryBanner me={me} />
      <ErrorLine text={error} />
      <button className="big primary" onClick={() => go('/patient/share')}>
        {ar.patient.share}
      </button>

      <h2>{ar.patient.myDoctors}</h2>
      {doctors.length === 0 ? (
        <p>{ar.patient.noDoctors}</p>
      ) : (
        doctors.map((d) => (
          <div className="card" key={d.doctorId}>
            {d.displayName}
            <button className="small" onClick={() => revoke(d.doctorId)}>
              {ar.patient.revokeDoctor}
            </button>
          </div>
        ))
      )}

      <VerifyButton patientId={me.id} />
      {events && (
        <Timeline
          events={events}
          actions={(root, stopped) =>
            root.event.type === 'med_add' && !stopped ? (
              dosing === root.event.seq ? (
                <LogDose
                  patientId={me.id}
                  medSeq={root.event.seq}
                  onCancel={() => setDosing(null)}
                  onDone={() => {
                    setDosing(null);
                    void load();
                  }}
                />
              ) : (
                <button className="small" onClick={() => setDosing(root.event.seq)}>
                  {ar.patient.logDose}
                </button>
              )
            ) : null
          }
        />
      )}

      <button className="big secondary" onClick={() => go('/patient/contacts')}>
        {ar.patient.contacts}
      </button>
      <button className="big secondary" onClick={() => go('/patient/settings')}>
        {ar.patient.settings}
      </button>
      <button className="big secondary" onClick={signOut}>
        {ar.signOut}
      </button>
    </Page>
  );
}
