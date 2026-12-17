export type EventType = 'med_add' | 'med_stop' | 'lab_add' | 'dose_log' | 'note_correction';
export type Role = 'doctor' | 'patient';

export interface HealthEvent {
  seq: number;
  patientId: string;
  authorId: string;
  authorRole: Role;
  type: EventType;
  payload: Record<string, unknown>;
  supersedes: number | null;
  createdAt: string;
  prevHash: string;
}

export const GENESIS_HASH = '0'.repeat(64);
