import { Button, Input, OptionSelect } from '@ew/ui/components';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { useDeferredValue, useState, type ReactElement } from 'react';
import { useApi, useCan } from '../session';
import { ACTIONS, ErrorNote, Loading, LogList, PageHeader } from '../ui';

/** The staff action log: owners read all of it, everyone else their own entries. */
export function Log(): ReactElement {
  const api = useApi();
  const can = useCan();
  const all = can('log.readAll');
  const [action, setAction] = useState('');
  const [workspace, setWorkspace] = useState('');
  const ws = useDeferredValue(/^[0-9a-f-]{36}$/i.test(workspace.trim()) ? workspace.trim() : '');
  const pages = useInfiniteQuery({
    queryKey: ['log', action, ws],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) =>
      api.log({
        ...(action ? { action } : {}),
        ...(ws ? { workspace: ws } : {}),
        ...(pageParam !== undefined ? { before: pageParam } : {}),
      }),
    getNextPageParam: (last) => (last.length === 100 ? last.at(-1)?.seq : undefined),
  });
  const verify = useMutation({ mutationFn: () => api.verifyLog() });
  const entries = pages.data?.pages.flat() ?? [];
  const exportUrl = `/v1/log/export?${new URLSearchParams({ ...(action ? { action } : {}), ...(ws ? { workspace: ws } : {}) }).toString()}`;
  return (
    <>
      <PageHeader
        title="Action log"
        actions={
          all ? (
            <>
              <Button
                variant="outline"
                disabled={verify.isPending}
                onClick={() => {
                  verify.mutate();
                }}
              >
                Check the log is intact
              </Button>
              <Button variant="outline" asChild>
                <a href={exportUrl}>Export CSV</a>
              </Button>
            </>
          ) : undefined
        }
      />
      <div className="flex flex-col gap-4 px-6 py-5">
        <p className="max-w-[72ch] text-[13px] text-ink-muted">
          {all
            ? 'Every staff action, newest first. Entries cannot be changed or removed; each carries the fingerprint of the one before, so a gap or an edit shows.'
            : 'Your own actions, newest first.'}
        </p>
        {verify.data ? (
          <p
            role="status"
            className={
              verify.data.ok
                ? 'rounded-control border border-settled/20 bg-settled-soft px-3 py-2 text-sm text-settled'
                : 'rounded-control border border-refused/20 bg-refused-soft px-3 py-2 text-sm text-refused'
            }
          >
            {verify.data.ok
              ? `Intact: all ${String(verify.data.entries)} entries check out.`
              : `Broken at entry ${String(verify.data.brokenAt)}: ${verify.data.problem ?? ''}.`}
          </p>
        ) : null}
        {verify.error ? <ErrorNote error={verify.error} /> : null}
        <div className="flex flex-wrap gap-3">
          <div className="w-64">
            <OptionSelect
              aria-label="Action"
              value={action || 'all'}
              onValueChange={(v) => {
                setAction(v === 'all' ? '' : v);
              }}
              options={[{ value: 'all', label: 'Every action' }, ...Object.entries(ACTIONS).map(([value, label]) => ({ value, label }))]}
            />
          </div>
          <Input
            aria-label="Workspace id"
            placeholder="Workspace id"
            className="w-80"
            value={workspace}
            onChange={(e) => {
              setWorkspace(e.target.value);
            }}
          />
        </div>
        {pages.error ? <ErrorNote error={pages.error} /> : null}
        {pages.isLoading ? <Loading /> : <LogList entries={entries} />}
        {pages.hasNextPage ? (
          <Button variant="outline" className="self-start" disabled={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>
            Show older
          </Button>
        ) : null}
      </div>
    </>
  );
}
