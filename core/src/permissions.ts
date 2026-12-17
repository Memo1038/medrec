import type { EventType, Role } from './event';

const RULES: Record<Role, readonly EventType[]> = {
  doctor: ['med_add', 'med_stop', 'lab_add', 'note_correction'],
  patient: ['dose_log', 'note_correction'],
};

export function canAppend(role: Role, type: EventType): boolean {
  const allowed = RULES[role];
  return allowed !== undefined && allowed.includes(type);
}
