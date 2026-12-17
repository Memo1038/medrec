import { useCallback, useEffect, useState } from 'react';
import { api, errorText } from '../api.ts';
import { ar } from '../i18n/ar.ts';
import type { StoredEvent } from '../types.ts';
import { ErrorLine, Page } from '../components/Page.tsx';
import { AddLab, AddMedication, CorrectRecord, StopMedication } from './Forms.tsx';
import { Timeline } from './Timeline.tsx';
import { VerifyButton } from './VerifyButton.tsx';

type Open = { kind: 'med' } | { kind: 'lab' } | { kind: 'stop'; seq: number } | { kind: 'fix'; seq: number } | null;

export function DoctorPatientFile({ patientId }: { patientId: string }) {
  const [events, setEvents] = useState<StoredEvent[] | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setEvents((await api<{ events: StoredEvent[] }>('GET', `events?patientId=${encodeURIComponent(patientId)}`)).events);
    } catch (e) {
      setError(errorText(e, ar.errors));
    }
  }, [patientId]);
  useEffect(() => void load(), [load]);

  const done = () => {
    setOpen(null);
    void load();
  };
  const common = { patientId, onDone: done, onCancel: () => setOpen(null) };

  return (
    <Page title={ar.doctor.patientFile} back="/doctor">
      <ErrorLine text={error} />
      {open?.kind === 'med' ? (
        <AddMedication {...common} />
      ) : (
        <button className="big primary" onClick={() => setOpen({ kind: 'med' })}>
          {ar.forms.addMed}
        </button>
      )}
      {open?.kind === 'lab' ? (
        <AddLab {...common} />
      ) : (
        <button className="big primary" onClick={() => setOpen({ kind: 'lab' })}>
          {ar.forms.addLab}
        </button>
      )}
      <VerifyButton patientId={patientId} />
      {events && (
        <Timeline
          events={events}
          actions={(root, stopped) => {
            const seq = root.event.seq;
            if (open && 'seq' in open && open.seq === seq) {
              return open.kind === 'stop' ? <StopMedication {...common} medSeq={seq} /> : <CorrectRecord {...common} seq={seq} />;
            }
            return (
              <div className="row">
                {root.event.type === 'med_add' && !stopped && (
                  <button className="small" onClick={() => setOpen({ kind: 'stop', seq })}>
                    {ar.forms.stopMed}
                  </button>
                )}
                <button className="small" onClick={() => setOpen({ kind: 'fix', seq })}>
                  {ar.forms.correct}
                </button>
              </div>
            );
          }}
        />
      )}
    </Page>
  );
}
