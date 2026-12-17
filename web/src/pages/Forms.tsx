import { useState, type ReactNode } from 'react';
import { api, errorText } from '../api.ts';
import { ar } from '../i18n/ar.ts';
import { ErrorLine } from '../components/Page.tsx';

const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined));

/** Shared wrapper: posts one event, reports errors, calls onDone after success. */
function EventForm({
  patientId,
  type,
  supersedes,
  build,
  onDone,
  onCancel,
  children,
}: {
  patientId: string;
  type: string;
  supersedes?: number;
  build: () => Record<string, unknown>;
  onDone: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('POST', 'events', { patientId, type, payload: clean(build()), ...(supersedes ? { supersedes } : {}) });
      onDone();
    } catch (err) {
      setError(errorText(err, ar.errors));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="card" onSubmit={submit}>
      {children}
      <ErrorLine text={error} />
      <div className="row">
        <button className="big primary" disabled={busy}>
          {ar.forms.submit}
        </button>
        <button type="button" className="big secondary" onClick={onCancel}>
          {ar.cancel}
        </button>
      </div>
    </form>
  );
}

type Common = { patientId: string; onDone: () => void; onCancel: () => void };

export function AddMedication(p: Common) {
  const [drug, setDrug] = useState('');
  const [dose, setDose] = useState('');
  const [frequency, setFrequency] = useState('');
  const [notes, setNotes] = useState('');
  return (
    <EventForm {...p} type="med_add" build={() => ({ drug, dose, frequency, notes })}>
      <label>
        {ar.forms.drug}
        <input value={drug} onChange={(e) => setDrug(e.target.value)} dir="auto" />
      </label>
      <label>
        {ar.forms.dose}
        <input value={dose} onChange={(e) => setDose(e.target.value)} dir="auto" />
      </label>
      <label>
        {ar.forms.frequency}
        <input value={frequency} onChange={(e) => setFrequency(e.target.value)} />
      </label>
      <label>
        {ar.forms.notes}
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
    </EventForm>
  );
}

export function AddLab(p: Common) {
  const [name, setName] = useState('');
  const [result, setResult] = useState('');
  const [date, setDate] = useState('');
  return (
    <EventForm {...p} type="lab_add" build={() => ({ name, result, date })}>
      <label>
        {ar.forms.labName}
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        {ar.forms.labValue}
        <input value={result} onChange={(e) => setResult(e.target.value)} dir="auto" />
      </label>
      <label>
        {ar.forms.date}
        <input value={date} onChange={(e) => setDate(e.target.value)} type="date" dir="ltr" />
      </label>
    </EventForm>
  );
}

export function StopMedication(p: Common & { medSeq: number }) {
  const [reason, setReason] = useState('');
  return (
    <EventForm {...p} type="med_stop" supersedes={p.medSeq} build={() => ({ reason })}>
      <label>
        {ar.forms.notes}
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
    </EventForm>
  );
}

export function CorrectRecord(p: Common & { seq: number }) {
  const [note, setNote] = useState('');
  return (
    <EventForm {...p} type="note_correction" supersedes={p.seq} build={() => ({ note })}>
      <label>
        {ar.forms.notes}
        <textarea value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
    </EventForm>
  );
}

export function LogDose(p: Common & { medSeq: number }) {
  const [taken, setTaken] = useState(true);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  return (
    <EventForm {...p} type="dose_log" build={() => ({ medSeq: p.medSeq, taken, from, to, note })}>
      <label>
        <input type="radio" name="taken" checked={taken} onChange={() => setTaken(true)} style={{ display: 'inline', width: 'auto' }} /> {ar.forms.taken}
      </label>
      <label>
        <input type="radio" name="taken" checked={!taken} onChange={() => setTaken(false)} style={{ display: 'inline', width: 'auto' }} /> {ar.forms.notTaken}
      </label>
      <label>
        {ar.forms.from}
        <input value={from} onChange={(e) => setFrom(e.target.value)} type="date" dir="ltr" />
      </label>
      <label>
        {ar.forms.to}
        <input value={to} onChange={(e) => setTo(e.target.value)} type="date" dir="ltr" />
      </label>
      <label>
        {ar.forms.notes}
        <textarea value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
    </EventForm>
  );
}
