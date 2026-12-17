import type { ReactNode } from 'react';
import type { StoredEvent } from '../types.ts';
import { ar } from '../i18n/ar.ts';

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const day = (iso: string) => new Date(iso).toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' });
const ROOT_TYPES = new Set(['med_add', 'lab_add']);

/** Which top-level record (medicine or lab) an event belongs to. */
function rootSeq(e: StoredEvent, bySeq: Map<number, StoredEvent>, depth = 0): number {
  if (ROOT_TYPES.has(e.event.type) || depth > 50) return e.event.seq;
  const target =
    e.event.type === 'dose_log' ? bySeq.get(Number(e.payload.medSeq)) : e.event.supersedes != null ? bySeq.get(e.event.supersedes) : undefined;
  return target ? rootSeq(target, bySeq, depth + 1) : e.event.seq;
}

export function isStopped(events: StoredEvent[], medSeq: number) {
  return events.some((e) => e.event.type === 'med_stop' && e.event.supersedes === medSeq);
}

export function Timeline({
  events,
  actions,
}: {
  events: StoredEvent[];
  /** Extra buttons for a top-level record (e.g. stop, correct, log a dose). */
  actions?: (root: StoredEvent, stopped: boolean) => ReactNode;
}) {
  if (events.length === 0) return <p>{ar.timeline.empty}</p>;
  const bySeq = new Map(events.map((e) => [e.event.seq, e]));
  const groups = new Map<number, StoredEvent[]>();
  for (const e of events) {
    const r = rootSeq(e, bySeq);
    if (!groups.has(r)) groups.set(r, []);
    if (r !== e.event.seq) groups.get(r)!.push(e);
  }
  const roots = events.filter((e) => groups.has(e.event.seq)).sort((a, b) => b.event.seq - a.event.seq);

  return (
    <ul className="timeline">
      {roots.map((root) => {
        const subs = (groups.get(root.event.seq) ?? []).sort((a, b) => b.event.seq - a.event.seq);
        const stopSeq = Math.min(...subs.filter((s) => s.event.type === 'med_stop').map((s) => s.event.seq), Infinity);
        return (
          <li key={root.event.seq} data-root="true">
            <Record e={root} />
            {actions?.(root, stopSeq !== Infinity)}
            {subs.length > 0 && (
              <ul className="timeline sub-list">
                {subs.map((s) => (
                  <li key={s.event.seq} className="sub">
                    <Record e={s} late={s.event.type === 'dose_log' && s.event.seq > stopSeq} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Record({ e, late }: { e: StoredEvent; late?: boolean }) {
  const p = e.payload;
  const who = e.event.authorRole === 'doctor' ? ar.timeline.doctorRole : ar.timeline.patientRole;
  if (e.corrupt) {
    return (
      <p role="alert" className="error">
        #{e.event.seq} — {ar.timeline.corrupt}
      </p>
    );
  }
  let body: ReactNode;
  switch (e.event.type) {
    case 'med_add':
      body = (
        <>
          <strong>
            {ar.timeline.med_add}: {str(p.drug)}
          </strong>{' '}
          {[str(p.dose), str(p.frequency)].filter(Boolean).join(' — ')}
          {p.startDate ? <div>{str(p.startDate)}</div> : null}
          {p.notes ? <div>{str(p.notes)}</div> : null}
        </>
      );
      break;
    case 'lab_add':
      body = (
        <>
          <strong>
            {ar.timeline.lab_add}: {str(p.name)}
          </strong>{' '}
          {str(p.result)}
          {p.date ? <div>{str(p.date)}</div> : null}
        </>
      );
      break;
    case 'med_stop':
      body = (
        <>
          <strong>{ar.timeline.stoppedBy}</strong> {str(p.reason)}
        </>
      );
      break;
    case 'dose_log':
      body = (
        <>
          <strong>{p.taken ? ar.timeline.taken : ar.timeline.notTaken}</strong>{' '}
          {[str(p.from), str(p.to)].filter(Boolean).join(' → ')} {str(p.note)}
          {late && <span className="late"> {ar.timeline.afterStop}</span>}
        </>
      );
      break;
    case 'note_correction':
      body = (
        <>
          <strong>{ar.timeline.correctedBy}</strong> {str(p.note)}
        </>
      );
      break;
  }
  return (
    <div>
      {body}
      <div>
        <time>{day(e.event.createdAt)}</time> · {ar.timeline.by} {who}
      </div>
    </div>
  );
}
