/** Workflow runs as the lists show them (workflows.runs, workflows.activity). */
export type RunStatus = 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';

export interface RunRow {
  readonly id: string;
  readonly workflow: string;
  /** What the workflow is called; none once it is gone. */
  readonly name?: string;
  readonly status: RunStatus;
  readonly trigger: { readonly type: string };
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly error?: { readonly step?: string; readonly code: string; readonly message: string };
  /** The record it ran on. */
  readonly about?: { readonly object: string; readonly id: string; readonly label: string };
  /** The person who caused it, by hand or by changing a record. */
  readonly startedBy: { readonly name: string } | null;
}

export interface Activity {
  readonly workflow: string;
  readonly last?: { readonly id: string; readonly status: RunStatus; readonly startedAt: string; readonly message?: string };
  /** In the last 30 days. */
  readonly runs: number;
  readonly failed: number;
}

export const RUN_TONE = { running: 'thread', waiting: 'attention', completed: 'settled', failed: 'refused', cancelled: 'neutral' } as const;
export const RUN_LABEL: Readonly<Record<RunStatus, string>> = {
  running: 'Running',
  waiting: 'Waiting',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

const ON_ITS_OWN: Readonly<Record<string, string>> = {
  schedule: 'Its schedule',
  webhook: 'A web request',
  connector: 'A connected service',
};

/** Who or what started a run. */
export function startedBy(r: Pick<RunRow, 'startedBy' | 'trigger'>): string {
  return ON_ITS_OWN[r.trigger.type] ?? r.startedBy?.name ?? 'The system';
}

/** How long a finished run took: "under a second", "12 seconds", "3 minutes", "2 hours", "4 days". */
export function took(r: Pick<RunRow, 'startedAt' | 'finishedAt'>): string | undefined {
  if (r.finishedAt === undefined) return undefined;
  const seconds = (new Date(r.finishedAt).getTime() - new Date(r.startedAt).getTime()) / 1000;
  const unit = (n: number, name: string): string => `${String(n)} ${name}${n === 1 ? '' : 's'}`;
  if (seconds < 1) return 'under a second';
  if (seconds < 60) return unit(Math.round(seconds), 'second');
  if (seconds < 3600) return unit(Math.round(seconds / 60), 'minute');
  if (seconds < 86_400) return unit(Math.round(seconds / 3600), 'hour');
  return unit(Math.round(seconds / 86_400), 'day');
}

/** The workflows people use first: latest run first, those that never ran after them by name. */
export function byLastRun<W extends { readonly id: string; readonly props: { readonly name: string } }>(
  workflows: readonly W[],
  activity: ReadonlyMap<string, Activity>,
): W[] {
  const at = (w: W): string => activity.get(w.id)?.last?.startedAt ?? '';
  return [...workflows].sort((x, y) => at(y).localeCompare(at(x)) || x.props.name.localeCompare(y.props.name));
}
