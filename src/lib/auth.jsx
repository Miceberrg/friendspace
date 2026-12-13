import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { forgetThisDevice } from './notifications';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined); // undefined = still loading
  const [profile, setProfile] = useState(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    // Keep this callback synchronous (Supabase recommends no awaits inside it).
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const userId = session?.user?.id;

  const refreshProfile = useCallback(async () => {
    if (!userId) {
      setProfile(null);
      return;
    }
    const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
    if (!error && !data) {
      // Login exists but profile is gone = member was removed.
      setNotice('Your account was removed from this space.');
      await supabase.auth.signOut();
      setProfile(null);
      return;
    }
    if (data) setProfile(data);
  }, [userId]);

  useEffect(() => {
    refreshProfile();
  }, [refreshProfile]);

  const value = {
    session,
    user: session?.user ?? null,
    profile,
    loading: session === undefined || (session && !profile),
    refreshProfile,
    notice,
    clearNotice: () => setNotice(''),
    signOut: async () => {
      await forgetThisDevice(); // stop push to this phone for this account
      await supabase.auth.signOut();
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
