import { UiProvider } from '@ew/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactElement, type ReactNode } from 'react';
import { ApiError, ConsoleApi, type Fetch } from './api';
import { ApiProvider } from './session';

/** Retry only what retrying can fix: network trouble and server errors, never refusals. */
function retry(failures: number, e: unknown): boolean {
  return failures < 2 && !(e instanceof ApiError && e.status < 500);
}

export function Providers({ children, fetchImpl }: { children: ReactNode; fetchImpl?: Fetch }): ReactElement {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry, staleTime: 10_000 }, mutations: { retry: false } } }),
  );
  const [api] = useState(() => new ConsoleApi(fetchImpl));
  return (
    <QueryClientProvider client={client}>
      <ApiProvider api={api}>
        <UiProvider>{children}</UiProvider>
      </ApiProvider>
    </QueryClientProvider>
  );
}
