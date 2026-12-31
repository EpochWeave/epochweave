import { BoxSkeleton, Button, LedgerTable, StatusBadge } from '@ew/ui/components';
import { RUN_LABEL, RUN_TONE, type RunRow } from './domain/runs';
import { TryAgain } from './try-again';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { formatMoment } from '../../shared/format/dates';
import type { WorkflowProps } from '@ew/shared/contracts';
import { ErrorNote } from '../../shared/ui/page';
import type { ReactElement } from 'react';

interface Version {
  readonly version: number;
  readonly at: string;
  readonly title: string;
  readonly ops: readonly { op: string; id?: string; entry?: { id: string; op: string; props?: Record<string, unknown> } }[];
}

/** Runs of this workflow; choosing one marks its steps on the canvas. */
export function RunsPanel({
  workflow,
  selected,
  onSelect,
}: {
  workflow: string;
  selected: string | undefined;
  onSelect: (id: string | undefined) => void;
}): ReactElement {
  const { settings } = useWorkspace();
  const runs = useRead<RunRow[]>('workflows.runs', { workflow, limit: 50 });
  const cancel = useWrite<{ runId: string }>('workflows.cancel');
  const when = (at: string): string => formatMoment(at, settings.timeZone);
  return (
    <div className="flex flex-col gap-3">
      {runs.error || cancel.error ? <ErrorNote error={runs.error ?? cancel.error} /> : null}
      {selected !== undefined ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={() => {
            onSelect(undefined);
          }}
        >
          Stop showing the run on the canvas
        </Button>
      ) : null}
      <LedgerTable
        caption="Runs of this workflow"
        rows={runs.data ?? []}
        rowKey={(r) => r.id}
        loading={runs.isLoading}
        empty="It has not run yet."
        columns={[
          {
            key: 'status',
            label: 'Status',
            skeleton: <BoxSkeleton className="h-5 w-20 rounded-sm" />,
            render: (r) => (
              <button
                type="button"
                className="text-left underline-offset-2 hover:underline"
                aria-pressed={r.id === selected}
                onClick={() => {
                  onSelect(r.id);
                }}
              >
                <StatusBadge tone={RUN_TONE[r.status]}>{RUN_LABEL[r.status]}</StatusBadge>
              </button>
            ),
          },
          { key: 'started', label: 'Started', render: (r) => when(r.startedAt) },
          {
            key: 'actions',
            label: '',
            render: (r) =>
              r.status === 'running' || r.status === 'waiting' ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={cancel.isPending}
                  onClick={() => {
                    cancel.mutate({ runId: r.id });
                  }}
                >
                  Cancel
                </Button>
              ) : r.error ? (
                <span className="flex flex-col items-start gap-1.5">
                  <span className="text-xs text-refused">{r.error.message}</span>
                  {r.status === 'failed' ? <TryAgain run={r.id} /> : null}
                </span>
              ) : null,
          },
        ]}
      />
    </div>
  );
}

/** Published versions of this workflow, from the workspace's metadata history. */
export function VersionsPanel({ workflow, onRestore }: { workflow: string; onRestore: (props: WorkflowProps) => void }): ReactElement {
  const { settings } = useWorkspace();
  const history = useRead<Version[]>('metadata.history');
  const versions = [...(history.data ?? [])].reverse().flatMap((v) => {
    const op = v.ops.find((o) => o.entry?.id === workflow || o.id === workflow);
    return op ? [{ v, props: op.entry?.props }] : [];
  });
  const when = (at: string): string => formatMoment(at, settings.timeZone);
  return (
    <div className="flex flex-col gap-3">
      {history.error ? <ErrorNote error={history.error} /> : null}
      <LedgerTable
        caption="Versions of this workflow"
        rows={versions}
        rowKey={(x) => String(x.v.version)}
        loading={history.isLoading}
        empty="No versions yet."
        columns={[
          { key: 'version', label: 'Version', render: (x) => `${String(x.v.version)} · ${when(x.v.at)}` },
          { key: 'title', label: 'Change', render: (x) => x.v.title },
          {
            key: 'restore',
            label: '',
            render: (x) =>
              x.props && typeof x.props['name'] === 'string' ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onRestore(x.props as unknown as WorkflowProps);
                  }}
                >
                  Restore
                </Button>
              ) : null,
          },
        ]}
      />
    </div>
  );
}
