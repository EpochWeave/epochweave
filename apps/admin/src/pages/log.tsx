import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@ew/ui/components';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Download, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import type { LogEntry } from '../api';
import {
  DataTable,
  ErrorNote,
  FilterChip,
  ListFooter,
  ListHeader,
  Loading,
  PersonAvatar,
  Toolbar,
  VERBS,
  about,
  addFilterClass,
  when,
} from '../kit';
import { useApi, useCan } from '../session';

const ACTION_NAMES: Record<string, string> = {
  'client.suspend': 'Suspended workspaces',
  'client.restore': 'Restored workspaces',
  'support.request': 'Support access asked',
  'support.read': 'Looks inside',
  'module.approve': 'Approved versions',
  'module.reject': 'Rejected versions',
  'module.pull': 'Pulled versions',
  'publisher.invite': 'Publishers invited',
  'publisher.endorse': 'Publishers vouched for',
  'staff.invite': 'Staff invited',
  'staff.signIn': 'Sign-ins',
};

/** The staff action log, as a list: owners read all of it, everyone else their own entries. */
export function Log(): ReactElement {
  const api = useApi();
  const can = useCan();
  const all = can('log.readAll');
  const [action, setAction] = useState<string | undefined>(undefined);
  const [search, setSearch] = useState('');
  const pages = useInfiniteQuery({
    queryKey: ['log', action],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) =>
      api.log({ ...(action !== undefined ? { action } : {}), ...(pageParam !== undefined ? { before: pageParam } : {}) }),
    getNextPageParam: (last) => (last.length === 100 ? last.at(-1)?.seq : undefined),
  });
  const check = useQuery({ queryKey: ['log-verify'], queryFn: () => api.verifyLog(), enabled: all });
  const s = search.trim().toLowerCase();
  const entries = (pages.data?.pages.flat() ?? []).filter(
    (e) => s === '' || [e.staffName, e.targetName, e.targetId, e.reason].some((x) => (x ?? '').toLowerCase().includes(s)),
  );
  const exportUrl = `/v1/log/export${action !== undefined ? `?action=${encodeURIComponent(action)}` : ''}`;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListHeader
        title="Action log"
        actions={
          all ? (
            <Button asChild variant="outline" className="h-9 rounded-[9px] px-3 font-medium">
              <a href={exportUrl}>
                <Download aria-hidden />
                Export CSV
              </a>
            </Button>
          ) : undefined
        }
      />
      {check.data ? (
        <div
          role="status"
          className={
            check.data.ok
              ? 'mx-6 mb-1.5 flex items-center gap-2.5 rounded-[10px] bg-settled-soft px-3 py-2.5 text-settled'
              : 'mx-6 mb-1.5 flex items-center gap-2.5 rounded-[10px] bg-refused-soft px-3 py-2.5 text-refused'
          }
        >
          {check.data.ok ? (
            <ShieldCheck aria-hidden className="size-4 shrink-0" />
          ) : (
            <ShieldAlert aria-hidden className="size-4 shrink-0" />
          )}
          <span className="flex-1">
            {check.data.ok ? (
              <>
                <b className="font-semibold">Intact.</b> All {check.data.entries.toLocaleString('en-GB')} entries check out: none changed or
                missing.
              </>
            ) : (
              <>
                <b className="font-semibold">Broken at entry {check.data.brokenAt}.</b> {check.data.problem}.
              </>
            )}
          </span>
          <button type="button" className="font-semibold hover:underline" onClick={() => void check.refetch()}>
            Check again
          </button>
        </div>
      ) : null}
      {!all ? <p className="px-6 text-[13px] text-ink-muted">Your own actions. Owners read everyone’s.</p> : null}
      <Toolbar search={search} onSearch={setSearch} placeholder="Workspace, publisher or person">
        {action !== undefined ? (
          <FilterChip
            onRemove={() => {
              setAction(undefined);
            }}
          >
            {ACTION_NAMES[action] ?? action}
          </FilterChip>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className={addFilterClass}>
                + Filter
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-60">
              {Object.entries(ACTION_NAMES).map(([k, v]) => (
                <DropdownMenuItem
                  key={k}
                  onSelect={() => {
                    setAction(k);
                  }}
                >
                  {v}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </Toolbar>
      {pages.error ? (
        <div className="px-6">
          <ErrorNote error={pages.error} />
        </div>
      ) : null}
      {pages.isLoading ? (
        <Loading />
      ) : (
        <DataTable<LogEntry>
          label="Action log"
          rows={entries}
          rowKey={(e) => String(e.seq)}
          columns={[
            {
              key: 'when',
              label: 'When',
              width: '110px',
              cell: (e) => <span className="ew-figures whitespace-nowrap text-ink-muted">{when(e.at)}</span>,
            },
            {
              key: 'what',
              label: 'What',
              cell: (e) => (
                <span className="flex items-center gap-2.5">
                  <PersonAvatar name={e.staffName ?? 'Server'} size="act" staff={e.staffName !== null} />
                  <span>
                    <b className="font-semibold">{e.staffName ?? 'Server'}</b> {VERBS[e.action] ?? e.action}
                    {e.targetType === 'staff' && e.targetId === e.staffId ? null : (
                      <>
                        {' '}
                        <b className="font-semibold">{e.targetName ?? e.targetId}</b>
                      </>
                    )}
                  </span>
                </span>
              ),
            },
            { key: 'reason', label: 'Reason given', cell: (e) => <span className="text-neutral-ink">{e.reason}</span> },
            {
              key: 'about',
              label: 'About',
              width: '136px',
              cell: (e) => <span className="whitespace-nowrap text-ink-muted">{about(e.targetType, e.action)}</span>,
            },
          ]}
        />
      )}
      {pages.hasNextPage ? (
        <div className="px-6 pt-3">
          <Button
            variant="outline"
            className="h-9 rounded-[9px] px-3 font-medium"
            disabled={pages.isFetchingNextPage}
            onClick={() => void pages.fetchNextPage()}
          >
            Show older
          </Button>
        </div>
      ) : null}
      <ListFooter left="Entries cannot be changed or removed. Each one carries the fingerprint of the one before." />
    </div>
  );
}
