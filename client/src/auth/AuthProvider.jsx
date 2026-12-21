import { useEffect, useSyncExternalStore } from 'react';
import api from '../services/api.js';
import { AuthContext } from './AuthContext.js';
import { createSession } from './session.js';

const session = createSession(api);

export default function AuthProvider({ children }) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);

  useEffect(() => {
    void session.restore();
    const revalidate = () => {
      if (document.visibilityState === 'visible') void session.revalidate();
    };
    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', revalidate);
    return () => {
      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', revalidate);
    };
  }, []);

  return (
    <AuthContext.Provider value={{ ...state, login: session.login,
      logout: session.logout, restore: session.restore, clearError: session.clearError }}>
      {children}
    </AuthContext.Provider>
  );
}
