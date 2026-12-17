import { canonicalize } from '../../core/src/index.ts';
import type { EventType } from '../../core/src/index.ts';
import { HttpError } from './errors.ts';

const EVENT_TYPES: readonly EventType[] = ['med_add', 'med_stop', 'lab_add', 'dose_log', 'note_correction'];
export const isEventType = (t: unknown): t is EventType => EVENT_TYPES.includes(t as EventType);

const bad = (code: string) => new HttpError(400, code);
const str = (v: unknown, max: number, required: boolean, name: string) => {
  if (v === undefined || v === null) {
    if (required) throw bad(`missing_${name}`);
    return;
  }
  if (typeof v !== 'string' || (required && v.trim() === '') || v.length > max) throw bad(`invalid_${name}`);
};

export function validatePayload(type: EventType, payload: unknown, supersedes: number | null): Record<string, unknown> {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) throw bad('invalid_payload');
  const p = payload as Record<string, unknown>;
  if (canonicalize(p).length > 20000) throw bad('payload_too_large');
  if (supersedes !== null && (!Number.isInteger(supersedes) || supersedes < 1)) throw bad('invalid_supersedes');
  switch (type) {
    case 'med_add':
      str(p.drug, 200, true, 'drug');
      str(p.dose, 200, false, 'dose');
      str(p.frequency, 200, false, 'frequency');
      str(p.notes, 2000, false, 'notes');
      str(p.startDate, 40, false, 'startDate');
      break;
    case 'med_stop':
      if (supersedes === null) throw bad('missing_supersedes');
      str(p.reason, 2000, false, 'reason');
      break;
    case 'lab_add':
      str(p.name, 200, true, 'name');
      str(p.result, 2000, false, 'result');
      str(p.date, 40, false, 'date');
      break;
    case 'dose_log':
      if (!Number.isInteger(p.medSeq) || (p.medSeq as number) < 1) throw bad('invalid_medSeq');
      if (typeof p.taken !== 'boolean') throw bad('invalid_taken');
      str(p.from, 40, false, 'from');
      str(p.to, 40, false, 'to');
      str(p.note, 2000, false, 'note');
      if (supersedes !== null) throw bad('invalid_supersedes');
      break;
    case 'note_correction':
      if (supersedes === null) throw bad('missing_supersedes');
      str(p.note, 2000, true, 'note');
      break;
  }
  return p;
}
