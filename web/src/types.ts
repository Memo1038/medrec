export interface StoredEvent {
  event: {
    seq: number;
    type: 'med_add' | 'med_stop' | 'lab_add' | 'dose_log' | 'note_correction';
    authorRole: 'doctor' | 'patient';
    supersedes: number | null;
    createdAt: string;
  };
  hash: string;
  payload: Record<string, unknown>;
  corrupt: boolean;
}

export interface Banner {
  contactInvites: { patientId: string; displayName: string | null }[];
  recoveries: { requestId: string; patientId: string; displayName: string | null; status: string; eligibleAt: string | null }[];
}
