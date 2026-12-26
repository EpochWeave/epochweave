import { LedgerTable, StatusBadge } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { ErrorNote, PageHeader } from '../app/ui';
import { useRead, useWorkspace } from '../app/workspace';

interface Run {
  readonly id: string;
  readonly workflow: string;
  readonly status: 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly error?: { step?: string; code: string; message: string };
}

const when = (at: string, timeZone: string): string =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(at));

const STATUS_TONE = { running: 'thread', waiting: 'attention', completed: 'settled', failed: 'refused', cancelled: 'neutral' } as const;
const STATUS_LABEL = { running: 'Running', waiting: 'Waiting', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled' } as const;

/** Recent workflow runs and how they ended. */
export function Runs(): ReactElement {
  const { id, meta, settings } = useWorkspace();
  const runs = useRead<Run[]>('workflows.runs', { limit: 200 });
  const nameOf = (id: string): string => {
    const c = meta.component(id);
    const name = c?.props['name'];
    return typeof name === 'string' ? name : id.replace(/^workflow:/, '');
  };
  return (
    <>
      <PageHeader title="Workflow runs" description="Yours, or everyone’s if you manage the workspace." />
      <div className="px-6 py-4">
        {runs.error ? <ErrorNote error={runs.error} /> : null}
        <LedgerTable
          caption="Workflow runs"
          rows={runs.data ?? []}
          rowKey={(r) => r.id}
          loading={runs.isLoading}
          empty="No workflow has run yet."
          columns={[
            {
              key: 'workflow',
              label: 'Workflow',
              render: (r) => (
                <Link className="underline-offset-2 hover:underline" to={`/w/${id}/builder/workflow/${r.workflow}?run=${r.id}`}>
                  {nameOf(r.workflow)}
                </Link>
              ),
            },
            {
              key: 'status',
              label: 'Status',
              render: (r) => <StatusBadge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</StatusBadge>,
            },
            { key: 'started', label: 'Started', render: (r) => when(r.startedAt, settings.timeZone) },
            {
              key: 'error',
              label: 'Problem',
              render: (r) => (r.error ? `${r.error.step !== undefined ? `${r.error.step}: ` : ''}${r.error.message}` : ''),
            },
          ]}
        />
      </div>
    </>
  );
}
