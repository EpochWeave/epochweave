import { LedgerTable, StatusBadge, TextSkeleton } from '@ew/ui/components';
import { useMemo, type ReactElement } from 'react';
import { Link, NavLink } from 'react-router';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import { formatMoment, ago } from '../../shared/format/dates';
import { RUN_LABEL, RUN_TONE, byLastRun, type Activity } from './domain/runs';
import { outdated } from './domain/step-catalog';
import { triggerText } from './domain/workflows';
import { type AvailableConnector } from '../connectors';

/** Only what needs attention: a workflow that is on and up to date says nothing. */
function Notes({ off, draft, toUpdate }: { off: boolean; draft: boolean; toUpdate: number }): ReactElement {
  return (
    <>
      {off ? <StatusBadge>Off</StatusBadge> : null}
      {draft ? <StatusBadge tone="attention">Unpublished changes</StatusBadge> : null}
      {toUpdate > 0 ? (
        <StatusBadge tone="attention">{toUpdate === 1 ? '1 step to update' : `${String(toUpdate)} steps to update`}</StatusBadge>
      ) : null}
    </>
  );
}

/** The workspace's workflows, the ones that ran last first: what starts each and how it is doing. */
export function WorkflowList(): ReactElement {
  const { id, meta, can, settings } = useWorkspace();
  const doing = useRead<Activity[]>('workflows.activity');
  const activity = useMemo(() => new Map((doing.data ?? []).map((a) => [a.workflow, a])), [doing.data]);
  const catalog = useRead<AvailableConnector[]>('connectors.catalog');
  const drafts = useRead<{ workflow: string; name: string; savedAt: string }[]>('workflows.drafts', {}, { enabled: can('manageMetadata') });
  const draftOf = (wf: string) => drafts.data?.find((d) => d.workflow === wf);
  const unpublished = (drafts.data ?? []).filter((d) => meta.component(d.workflow) === undefined);
  return (
    <>
      {doing.error ? <ErrorNote error={doing.error} /> : null}
      {unpublished.length > 0 ? (
        <div className="mb-4 flex flex-col gap-1 rounded-lg border border-rule p-3">
          <p className="text-sm font-medium">Not published yet</p>
          <ul className="flex flex-col gap-1">
            {unpublished.map((d) => (
              <li key={d.workflow} className="flex items-center gap-2 text-sm">
                <NavLink className="font-medium underline-offset-2 hover:underline" to={`/w/${id}/workflows/${d.workflow}`}>
                  {d.name}
                </NavLink>
                <span className="text-ink-muted">draft saved {formatMoment(d.savedAt, settings.timeZone)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <LedgerTable
        caption="Workflows"
        rows={byLastRun(meta.workflows(), activity)}
        rowKey={(w) => w.id}
        empty="No workflow yet. A workflow runs steps when something happens: a record changes, a time comes, someone runs it."
        columns={[
          {
            key: 'name',
            label: 'Workflow',
            render: (w) => (
              <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <NavLink className="font-medium underline-offset-2 hover:underline" to={`/w/${id}/workflows/${w.id}`}>
                  {w.props.name}
                </NavLink>
                <Notes
                  off={w.props.enabled === false}
                  draft={draftOf(w.id) !== undefined}
                  toUpdate={outdated(w.props, catalog.data ?? []).length}
                />
              </span>
            ),
          },
          { key: 'trigger', label: 'Starts', render: (w) => <span className="text-ink-muted">{triggerText(meta, w.props.trigger)}</span> },
          {
            key: 'last',
            label: 'Last run',
            render: (w) => {
              const last = activity.get(w.id)?.last;
              if (doing.isLoading) return <TextSkeleton className="w-28" />;
              if (last === undefined) return <span className="text-ink-faint">Never</span>;
              return (
                <Link
                  className="inline-flex items-center gap-2 underline-offset-2 hover:underline"
                  to={`/w/${id}/workflows/${w.id}?run=${last.id}`}
                  title={last.message}
                >
                  <StatusBadge tone={RUN_TONE[last.status]}>{RUN_LABEL[last.status]}</StatusBadge>
                  {ago(last.startedAt)}
                </Link>
              );
            },
          },
          {
            key: 'month',
            label: 'Last 30 days',
            align: 'end',
            render: (w) => {
              const a = activity.get(w.id);
              if (doing.isLoading) return <TextSkeleton className="ml-auto w-14" />;
              if (a === undefined || a.runs === 0) return <span className="text-ink-faint">No runs</span>;
              return (
                <span className="ew-figures">
                  {a.runs.toLocaleString()} {a.runs === 1 ? 'run' : 'runs'}
                  {a.failed > 0 ? <span className="text-refused">, {a.failed.toLocaleString()} failed</span> : null}
                </span>
              );
            },
          },
        ]}
      />
    </>
  );
}
