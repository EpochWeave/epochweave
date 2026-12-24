import { createContext, useCallback, useContext, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { ApiClient, type Fetch } from '../api/client';

const KEY = 'ew.session';

interface Stored {
  readonly token: string;
  readonly expiresAt: string;
}

function load(): Stored | undefined {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw === null) return undefined;
    const s = JSON.parse(raw) as Stored;
    return new Date(s.expiresAt).getTime() > Date.now() ? s : undefined;
  } catch {
    return undefined;
  }
}

function save(s: Stored | undefined): void {
  try {
    if (s) window.localStorage.setItem(KEY, JSON.stringify(s));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage can be unavailable (private mode); the session then lasts as long as the tab.
  }
}

interface SessionValue {
  readonly api: ApiClient;
  readonly signedIn: boolean;
  /** Keep a session the server just issued. */
  readonly begin: (s: Stored) => void;
  readonly end: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | undefined>(undefined);

export function SessionProvider({ children, fetchImpl }: { children: ReactNode; fetchImpl?: Fetch }): ReactElement {
  const [session, setSession] = useState<Stored | undefined>(load);
  const forget = useCallback(() => {
    save(undefined);
    setSession(undefined);
  }, []);
  const api = useMemo(() => new ApiClient(() => session?.token, forget, fetchImpl), [session, forget, fetchImpl]);
  const value = useMemo<SessionValue>(
    () => ({
      api,
      signedIn: session !== undefined,
      begin: (s) => {
        save(s);
        setSession(s);
      },
      end: async () => {
        await api.signOut().catch(() => undefined);
        forget();
      },
    }),
    [api, session, forget],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession needs a SessionProvider');
  return s;
}
