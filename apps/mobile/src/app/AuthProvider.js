import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { clearInvoices } from '../files/invoice.js';
import { forgetPushToken } from '../push/push.js';
import { createServices } from './services.js';

const Ctx = createContext(null);

/** Owns the session manager and API client, starts the sign-in check once, and re-renders on every session change. */
export function AuthProvider({ children, services }) {
  const ref = useRef(services ?? null);
  if (!ref.current) ref.current = createServices();
  const { session, api } = ref.current;
  const [state, setState] = useState(session.getState());

  useEffect(() => {
    const stop = session.subscribe(setState);
    session.bootstrap();
    return stop;
  }, [session]);

  const value = useMemo(
    () => ({
      state,
      api,
      login: session.login,
      logout: async () => {
        await clearInvoices();
        await session.logout();
        await forgetPushToken();
      },
      refreshSession: session.refresh,
      retryBoot: session.bootstrap,
    }),
    [state, api, session],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth needs an AuthProvider');
  return v;
}
