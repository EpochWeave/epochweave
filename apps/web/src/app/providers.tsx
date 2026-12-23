import { ToastProvider, TooltipProvider } from '@ew/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactElement, type ReactNode } from 'react';
import { ApiError, type Fetch } from '../api/client';
import { SessionProvider } from './session';

/** Retry only what retrying can fix: network trouble and server errors, never refusals. */
function retry(failures: number, e: unknown): boolean {
  return failures < 2 && !(e instanceof ApiError && e.status < 500);
}

export function Providers({ children, fetchImpl }: { children: ReactNode; fetchImpl?: Fetch }): ReactElement {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry, staleTime: 15_000, refetchOnWindowFocus: true }, mutations: { retry: false } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <SessionProvider {...(fetchImpl ? { fetchImpl } : {})}>
        <TooltipProvider>
          <ToastProvider>{children}</ToastProvider>
        </TooltipProvider>
      </SessionProvider>
    </QueryClientProvider>
  );
}
