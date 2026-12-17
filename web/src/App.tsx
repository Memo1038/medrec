import { useEffect } from 'react';
import { SessionProvider, useSession } from './auth.tsx';
import { go, useRoute } from './router.ts';
import { ar } from './i18n/ar.ts';
import { Page } from './components/Page.tsx';
import { Login } from './pages/Login.tsx';
import { RegisterPatient } from './pages/RegisterPatient.tsx';
import { DoctorAuth, Pending } from './pages/DoctorAuth.tsx';
import { PatientHome } from './pages/PatientHome.tsx';
import { DoctorHome } from './pages/DoctorHome.tsx';
import { DoctorPatientFile } from './pages/DoctorPatientFile.tsx';
import { ShareCode } from './pages/ShareCode.tsx';
import { TrustedContacts } from './pages/TrustedContacts.tsx';
import { DeviceSettings } from './pages/DeviceSettings.tsx';
import { Recover } from './pages/Recover.tsx';

const PUBLIC = new Set(['/login', '/register', '/doctor-login', '/recover']);

function Routes() {
  const { loading, profile } = useSession();
  const route = useRoute();

  // Where this person is allowed to be.
  let target: string | null = null;
  if (!loading) {
    if (!profile) target = PUBLIC.has(route) ? null : '/login';
    else if (profile.role === 'doctor' && profile.status === 'pending') target = route === '/pending' ? null : '/pending';
    else if (profile.role === 'doctor') target = route.startsWith('/doctor/') || route === '/doctor' ? null : '/doctor';
    else if (profile.role === 'patient') target = route.startsWith('/patient') ? null : '/patient';
    else target = '/login';
  }
  useEffect(() => {
    if (target && target !== route) go(target);
  }, [target, route]);

  if (loading || (target && target !== route)) return <Page title={ar.appName}>{ar.loading}</Page>;

  if (!profile) {
    if (route === '/register') return <RegisterPatient />;
    if (route === '/doctor-login') return <DoctorAuth />;
    if (route === '/recover') return <Recover />;
    return <Login />;
  }
  if (profile.role === 'doctor') {
    if (profile.status === 'pending') return <Pending />;
    const m = /^\/doctor\/patient\/([0-9a-f-]{36}|[\w-]+)$/.exec(route);
    return m ? <DoctorPatientFile patientId={m[1]} /> : <DoctorHome />;
  }
  if (route === '/patient/share') return <ShareCode />;
  if (route === '/patient/contacts') return <TrustedContacts />;
  if (route === '/patient/settings') return <DeviceSettings />;
  return <PatientHome />;
}

export function App() {
  useEffect(() => {
    document.documentElement.dir = 'rtl';
    document.documentElement.lang = 'ar';
    document.title = ar.appName;
  }, []);
  return (
    <SessionProvider>
      <Routes />
    </SessionProvider>
  );
}
