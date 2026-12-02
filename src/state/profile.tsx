import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { removeKey, STORE_KEYS, writeJson } from '@/lib/local-store';
import { parseStoredProfile, type Profile } from '@/lib/profile';
import { secureStorage } from '@/lib/secure-store';

type ProfileState = {
  profile: Profile | null;
  /** False until the stored profile has been read, so screens do not redirect during the read. */
  loaded: boolean;
  saveProfile: (p: Profile) => Promise<void>;
  clearProfile: () => Promise<void>;
};

const Ctx = createContext<ProfileState | null>(null);

/** The on-phone profile (see lib/profile.ts). It replaces signing in; it is never uploaded. */
export function ProfileProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    // readJson merges over a fallback object, which would turn "no profile" into an empty one,
    // so the raw value is read and checked here instead.
    secureStorage
      .getItem(STORE_KEYS.profile)
      .then((raw) => (raw ? parseStoredProfile(JSON.parse(raw)) : null))
      .catch(() => null)
      .then((p) => {
        if (!alive) return;
        setProfile(p);
        setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const saveProfile = useCallback(async (p: Profile) => {
    setProfile(p);
    await writeJson(STORE_KEYS.profile, p);
  }, []);

  const clearProfile = useCallback(async () => {
    setProfile(null);
    await removeKey(STORE_KEYS.profile);
  }, []);

  const value = useMemo(() => ({ profile, loaded, saveProfile, clearProfile }), [profile, loaded, saveProfile, clearProfile]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useProfile(): ProfileState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useProfile must be used inside ProfileProvider');
  return v;
}
