import { Button, formatDate } from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FlaskConical, Info, Megaphone, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { useSession } from '../shared/workspace/session';
import { useRead, useWorkspace } from '../shared/workspace/workspace';
import type { SampleStatus } from '../shared/metadata/sample-data';
import { changesSetup } from '../shared/workspace/access';

const DISMISSED = 'ew.dismissed-announcements';

function dismissed(): string[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(DISMISSED) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Notices from EpochWeave (ADR 0034). Each can be closed; it stays closed in this browser. */
export function AnnouncementBanners(): ReactElement | null {
  const { api } = useSession();
  const [closed, setClosed] = useState(dismissed);
  const q = useQuery({ queryKey: ['announcements'], queryFn: () => api.announcements(), staleTime: 5 * 60_000, retry: false });
  const shown = (q.data?.announcements ?? []).filter((a) => !closed.includes(a.id));
  if (shown.length === 0) return null;
  return (
    <>
      {shown.map((a) => {
        const Icon = a.tone === 'attention' ? TriangleAlert : Megaphone;
        return (
          <div
            key={a.id}
            role="note"
            className={
              a.tone === 'attention'
                ? 'flex items-start gap-3 border-b border-attention/30 bg-attention-soft px-5 py-2 text-[13px] text-ink'
                : 'flex items-start gap-3 border-b border-rule bg-sunken px-5 py-2 text-[13px] text-ink'
            }
          >
            <Icon
              aria-hidden
              className={a.tone === 'attention' ? 'mt-0.5 size-4 shrink-0 text-attention' : 'mt-0.5 size-4 shrink-0 text-ink-muted'}
            />
            <p className="flex-1">
              <span className="font-medium">{a.title}</span>
              {a.body !== '' ? <span className="text-ink"> {a.body}</span> : null}
            </p>
            <Button
              variant="ghost"
              size="icon"
              className="-my-1 size-7"
              aria-label={`Close the notice: ${a.title}`}
              onClick={() => {
                const next = [...closed, a.id].slice(-50);
                setClosed(next);
                try {
                  window.localStorage.setItem(DISMISSED, JSON.stringify(next));
                } catch {
                  // Without storage the notice closes for this visit only.
                }
              }}
            >
              <X aria-hidden className="size-4" />
            </Button>
          </div>
        );
      })}
    </>
  );
}

/** Everyone sees when the workspace is set to be deleted; owners can keep it from the settings page. */
export function ClosingBanner(): ReactElement | null {
  const { id } = useWorkspace();
  const deletion = useRead<{ deletion: { dueAt: string } | null }>('workspace.deletion').data?.deletion;
  if (!deletion) return null;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-refused/30 bg-refused-soft px-5 py-2 text-[13px] text-ink"
    >
      <Info aria-hidden className="size-4 shrink-0 text-refused" />
      <span className="flex-1">This workspace will be deleted on {formatDate(deletion.dueAt.slice(0, 10))}, with everything in it.</span>
      <Link className="font-medium text-ink underline" to={`/w/${id}/settings/data`}>
        Keep it or export the data
      </Link>
    </div>
  );
}

/**
 * While the workspace holds sample data, every page says so (ADR 0045). It also watches a request
 * to load, reset or remove it, and refreshes the screens when that is done.
 */
export function SampleDataBanner(): ReactElement | null {
  const { id, can } = useWorkspace();
  const queryClient = useQueryClient();
  const { data } = useRead<SampleStatus>('sampleData.status', {}, { every: (d) => (d?.running ? 1_000 : false) });
  const running = data?.running ?? null;
  const before = useRef(running);
  useEffect(() => {
    if (before.current !== null && running === null) void queryClient.invalidateQueries({ queryKey: [id] });
    before.current = running;
  }, [running, queryClient, id]);
  if (!data || (data.loaded.length === 0 && running === null)) return null;
  return (
    <div
      role="note"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-attention/30 bg-attention-soft px-5 py-2 text-[13px] text-ink"
    >
      <FlaskConical aria-hidden className="size-4 shrink-0 text-attention" />
      <span className="flex-1">
        {running !== null ? 'Sample data is being changed.' : 'This workspace holds sample data: made-up records for a demo.'}
      </span>
      {changesSetup(can) ? (
        <Link className="font-medium text-ink underline" to={`/w/${id}/settings/sample-data`}>
          Sample data
        </Link>
      ) : null}
    </div>
  );
}
