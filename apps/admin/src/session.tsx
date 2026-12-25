import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { createContext, useContext, type ReactElement, type ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { ApiError, ConsoleApi, type Me } from './api';
import { ErrorNote, Loading } from './kit';

const ApiContext = createContext<ConsoleApi>(new ConsoleApi());

export function ApiProvider({ api, children }: { api: ConsoleApi; children: ReactNode }): ReactElement {
  return <ApiContext.Provider value={api}>{children}</ApiContext.Provider>;
}

export function useApi(): ConsoleApi {
  return useContext(ApiContext);
}

export function useMe(): UseQueryResult<Me> {
  const api = useApi();
  return useQuery({ queryKey: ['me'], queryFn: () => api.me(), retry: false, staleTime: 60_000 });
}

/** What the signed-in staff member may do. */
export function useCan(): (capability: string) => boolean {
  const me = useMe();
  return (c) => me.data?.capabilities.includes(c) === true;
}

/** Pages behind sign-in: no session sends you to sign in, then back. */
export function RequireStaff(): ReactElement {
  const me = useMe();
  const loc = useLocation();
  if (me.isLoading) return <Loading label="Opening the console" />;
  if (me.error instanceof ApiError && me.error.status === 401)
    return <Navigate to={`/sign-in?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (me.error)
    return (
      <div className="p-6">
        <ErrorNote error={me.error} />
      </div>
    );
  return <Outlet />;
}
