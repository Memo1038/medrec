import { useCallback, useEffect, useState } from 'react';
import { api, errorText } from '../api.ts';
import { useSession } from '../auth.tsx';
import { ar } from '../i18n/ar.ts';
import { go } from '../router.ts';
import { ErrorLine, Page } from '../components/Page.tsx';
import { QrScanner, scannerAvailable } from '../components/QrScanner.tsx';
import { RecoveryBanner } from '../components/RecoveryBanner.tsx';

interface PatientRow {
  patientId: string;
  displayName: string | null;
  patientCode: string;
}

export function DoctorHome() {
  const { profile, signOut } = useSession();
  const [patients, setPatients] = useState<PatientRow[]>([]);
  const [patientCode, setPatientCode] = useState('');
  const [code, setCode] = useState('');
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setPatients((await api<{ patients: PatientRow[] }>('GET', 'patients')).patients);
    } catch (e) {
      setError(errorText(e, ar.errors));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const redeem = useCallback(async (pc: string, c: string) => {
    setError(null);
    try {
      const r = await api<{ patientId: string }>('POST', 'grants/redeem', { patientCode: pc, code: c });
      go(`/doctor/patient/${r.patientId}`);
    } catch (e) {
      setError(errorText(e, ar.errors));
    }
  }, []);

  const onScan = useCallback(
    (r: { patientCode: string; code: string }) => {
      setScanning(false);
      void redeem(r.patientCode, r.code);
    },
    [redeem],
  );
  const closeScan = useCallback(() => setScanning(false), []);

  return (
    <Page title={ar.doctor.home}>
      <RecoveryBanner me={profile!} />
      {patients.length === 0 ? (
        <p>{ar.doctor.noPatients}</p>
      ) : (
        patients.map((p) => (
          <div className="card" key={p.patientId}>
            <div>{p.displayName}</div>
            <div dir="ltr">{p.patientCode}</div>
            <button className="small" onClick={() => go(`/doctor/patient/${p.patientId}`)}>
              {ar.doctor.open}
            </button>
          </div>
        ))
      )}

      <h2>{ar.doctor.addPatient}</h2>
      {scanning && <QrScanner onResult={onScan} onClose={closeScan} />}
      {scannerAvailable() && !scanning && (
        <button className="big secondary" onClick={() => setScanning(true)}>
          {ar.doctor.scan}
        </button>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void redeem(patientCode, code);
        }}
      >
        <label>
          {ar.doctor.patientCode}
          <input value={patientCode} onChange={(e) => setPatientCode(e.target.value)} dir="ltr" autoCapitalize="characters" />
        </label>
        <label>
          {ar.doctor.shareCode}
          <input value={code} onChange={(e) => setCode(e.target.value)} dir="ltr" inputMode="numeric" maxLength={6} />
        </label>
        <ErrorLine text={error} />
        <button className="big primary">{ar.doctor.redeem}</button>
      </form>
      <button className="big secondary" onClick={signOut}>
        {ar.signOut}
      </button>
    </Page>
  );
}
