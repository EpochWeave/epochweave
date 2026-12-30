import { LedgerTable, OptionSelect, StatusBadge, BoxSkeleton } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import { TryAgain } from './try-again';
import { RUN_LABEL, RUN_TONE, startedBy, took, type RunRow } from './domain/runs';
import { changesSetup } from '../../shared/workspace/access';
import { formatMoment, ago } from '../../shared/format/dates';

const SHOW = [
  { value: 'all', label: 'All runs' },
  { value: 'failed', label: 'Failed' },
  { value: 'waiting', label: 'Waiting' },
  { value: 'running', label: 'Running' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
];

/** Recent workflow runs: what ran, on which record, who started it and how it ended. */
export function RunList(): ReactElement {
  const { id, meta, settings, can } = useWorkspace();
  const [show, setShow] = useState('all');
  const runs = useRead<RunRow[]>('workflows.runs', { limit: 200, ...(show === 'all' ? {} : { status: show }) }, { keepPrevious: true });
  const nameOf = (workflow: string): string => {
    const name = meta.component(workflow)?.props['name'];
    return typeof name === 'string' ? name : workflow.replace(/^workflow:/, '');
  };
  const exactly = (at: string): string => formatMoment(at, settings.timeZone);
  return (
    <div className="flex flex-col gap-3">
      <OptionSelect aria-label="Show" className="w-40" value={show} onValueChange={setShow} options={SHOW} />
      {runs.error ? <ErrorNote error={runs.error} /> : null}
      <LedgerTable
        caption="Workflow runs"
        rows={runs.data ?? []}
        rowKey={(r) => r.id}
        loading={runs.isLoading}
        empty={show === 'all' ? 'No workflow has run yet.' : 'No runs like that.'}
        columns={[
          {
            key: 'workflow',
            label: 'Workflow',
            // A run opens in the workflow's editor, which is only for people who may change workflows.
            render: (r) =>
              changesSetup(can) ? (
                <Link className="font-medium underline-offset-2 hover:underline" to={`/w/${id}/workflows/${r.workflow}?run=${r.id}`}>
                  {nameOf(r.workflow)}
                </Link>
              ) : (
                <span className="font-medium">{nameOf(r.workflow)}</span>
              ),
          },
          {
            key: 'about',
            label: 'Ran on',
            render: (r) =>
              r.about === undefined ? null : meta.object(r.about.object) === undefined ? (
                r.about.label
              ) : (
                <Link className="underline-offset-2 hover:underline" to={`/w/${id}/o/${r.about.object}/${r.about.id}`}>
                  {r.about.label}
                </Link>
              ),
          },
          {
            key: 'result',
            label: 'Result',
            skeleton: <BoxSkeleton className="h-5 w-20 rounded-sm" />,
            render: (r) => {
              const time = took(r);
              return (
                <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1 max-md:justify-end">
                  <StatusBadge tone={RUN_TONE[r.status]}>{RUN_LABEL[r.status]}</StatusBadge>
                  {r.error !== undefined ? (
                    <>
                      <span className="whitespace-normal text-refused">{r.error.message}</span>
                      {r.status === 'failed' ? <TryAgain run={r.id} /> : null}
                    </>
                  ) : r.status === 'completed' && time !== undefined ? (
                    <span className="text-ink-muted">in {time}</span>
                  ) : null}
                </span>
              );
            },
          },
          { key: 'by', label: 'Started by', render: (r) => startedBy(r) },
          {
            key: 'started',
            label: 'Started',
            render: (r) => (
              <time dateTime={r.startedAt} title={exactly(r.startedAt)}>
                {ago(r.startedAt)}
              </time>
            ),
          },
        ]}
      />
    </div>
  );
}
