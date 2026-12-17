import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, onSignedOut, readSession, storeSession, type Session } from './api.ts';

export interface Profile {
  id: string;
  role: 'patient' | 'doctor' | 'admin';
  status: 'pending' | 'approved';
  displayName: string | null;
  patientCode: string | null;
}

interface Ctx {
  loading: boolean;
  profile: Profile | null;
  signIn(s: Session): Promise<Profile | null>;
  signOut(): void;
}

const SessionCtx = createContext<Ctx>({ loading: true, profile: null, signIn: async () => null, signOut: () => {} });
export const useSession = () => useContext(SessionCtx);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(() => readSession() !== null);

  const load = useCallback(async () => {
    try {
      setProfile(await api<Profile>('GET', 'me'));
    } catch (e) {
      // Only a rejected session signs the device out; a network failure keeps the stored session.
      if (e instanceof ApiError && e.status === 401) storeSession(null);
      setProfile(null);
    }
  }, []);

  useEffect(() => {
    if (readSession()) load().finally(() => setLoading(false));
    const out = () => setProfile(null);
    onSignedOut.handlers.add(out);
    return () => void onSignedOut.handlers.delete(out);
  }, [load]);

  const value = useMemo<Ctx>(
    () => ({
      loading,
      profile,
      async signIn(s) {
        storeSession(s);
        try {
          const p = await api<Profile>('GET', 'me');
          setProfile(p);
          return p;
        } catch {
          storeSession(null);
          return null;
        }
      },
      signOut() {
        storeSession(null);
        setProfile(null);
        window.location.hash = '#/login';
      },
    }),
    [loading, profile],
  );
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}
