import { Button, Spinner, useToast } from '@ew/ui/components';
import { useQueryClient } from '@tanstack/react-query';
import { ListChecks, X } from 'lucide-react';
import { useEffect, useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { describeError } from '../shared/api/client';
import type { WorkflowInfo } from '../shared/metadata/metadata';
import { changesSetup } from '../shared/workspace/access';
import { useRead, useWorkspace, useWrite } from '../shared/workspace/workspace';

const KEY = 'ew.not-now';

function notNow(): string[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const whileNone = (w: WorkflowInfo): string | undefined =>
  w.props.enabled !== false && w.props.trigger.type === 'manual' ? w.props.trigger.whileNone : undefined;

/**
 * What gets the system ready and has not been run: a workflow that asks to be offered while there
 * are no records of an object. One at a time, to those who look after the setup.
 */
export function GetReadyBanner(): ReactElement | null {
  const { id, meta, can } = useWorkspace();
  const [closed, setClosed] = useState(notNow);
  const open = changesSetup(can) ? meta.workflows().filter((w) => whileNone(w) !== undefined && !closed.includes(`${id}:${w.id}`)) : [];
  const [first] = open;
  if (!first) return null;
  return (
    <Offer
      key={first.id}
      workflow={first}
      object={whileNone(first) ?? ''}
      onClose={() => {
        const next = [...closed, `${id}:${first.id}`].slice(-100);
        setClosed(next);
        try {
          window.localStorage.setItem(KEY, JSON.stringify(next));
        } catch {
          // Without storage it is offered again on the next visit.
        }
      }}
    />
  );
}

function Offer({ workflow, object, onClose }: { workflow: WorkflowInfo; object: string; onClose: () => void }): ReactElement | null {
  const { id } = useWorkspace();
  const queryClient = useQueryClient();
  const toast = useToast();
  const count = useRead<{ total: number }>('records.count', { object });
  const start = useWrite<{ workflow: string }, { runId: string }>('workflows.start');
  const runId = start.data?.runId;
  const run = useRead<{ status: string; error?: { message: string } }>(
    'workflows.run',
    { runId },
    { enabled: runId !== undefined, every: (r) => (r === undefined || r.status === 'running' ? 1000 : false) },
  );
  const status = run.data?.status;
  const { name, description } = workflow.props;
  useEffect(() => {
    if (status !== 'completed') return;
    toast({ tone: 'settled', message: `${name}: done` });
    void queryClient.invalidateQueries({ queryKey: [id] });
  }, [status, name, id, queryClient, toast]);
  if (count.data?.total !== 0 || status === 'completed') return null;
  const failed = start.error
    ? describeError(start.error)
    : status === 'failed'
      ? (run.data?.error?.message ?? 'It did not finish')
      : undefined;
  const busy = failed === undefined && (start.isPending || runId !== undefined);
  return (
    <div
      role="note"
      aria-label={name}
      className="flex items-center gap-3 border-b border-rule bg-thread-soft px-5 py-2 text-[13px] text-ink max-sm:items-start"
    >
      <ListChecks aria-hidden className="size-4 shrink-0 text-thread max-sm:mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
        <p className="min-w-60 flex-1">
          <span className="font-medium">{name}</span>
          {failed !== undefined ? (
            <span className="text-refused"> It stopped: {failed}</span>
          ) : description !== undefined ? (
            <span> {description}</span>
          ) : null}
        </p>
        {status === 'waiting' ? (
          <Link className="font-medium underline" to={`/w/${id}/workflows/${workflow.id}?run=${runId ?? ''}`}>
            It waits for an answer
          </Link>
        ) : (
          <Button
            size="sm"
            disabled={busy}
            onClick={() => {
              start.mutate({ workflow: workflow.id });
            }}
          >
            {busy ? <Spinner /> : null}
            {busy ? 'Working on it' : failed !== undefined ? 'Try again' : 'Do it now'}
          </Button>
        )}
      </div>
      <Button variant="ghost" size="icon" className="-my-1 size-7" aria-label={`Not now: ${name}`} onClick={onClose}>
        <X aria-hidden className="size-4" />
      </Button>
    </div>
  );
}
