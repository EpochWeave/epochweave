import type { WorkflowProps, WorkflowStep } from '@ew/shared/contracts';

/**
 * The run inspector (ADR 0041): how each step of a run went, what it was given and what it gave,
 * worked out from the run's journal and its own copy of the workflow.
 */

export type RunStatusKind = 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';

export interface RunStep {
  readonly path: string;
  readonly status: 'started' | 'waiting' | 'done' | 'failed';
  readonly output: unknown;
  readonly input?: unknown;
  readonly error?: { readonly code: string; readonly message: string; readonly details?: unknown };
  readonly startedAt?: string;
  readonly at: string;
}

export interface InspectedRun {
  /** What its steps read and wrote is left out: the reader's role hides fields. */
  readonly withheld?: boolean;
  readonly id: string;
  readonly workflow: string;
  readonly status: RunStatusKind;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly wakeAt?: string;
  readonly trigger: Record<string, unknown>;
  readonly error?: { readonly step?: string; readonly code: string; readonly message: string };
  readonly definition?: WorkflowProps;
  readonly steps: readonly RunStep[];
  /** It was only tried: nothing was saved or sent. */
  readonly tried?: { /** Whether the trigger's condition held. */ readonly starts: boolean };
}

/** What trying a workflow gives back (workflows.try). */
export type Rehearsed = Omit<InspectedRun, 'id' | 'workflow' | 'tried'> & { readonly starts: boolean };

/** A try, to look through like a run. How long its steps took says nothing about a real run. */
export const asRun = ({ starts, steps, ...r }: Rehearsed): InspectedRun => ({
  ...r,
  id: `try:${r.startedAt}`,
  workflow: '',
  steps: steps.map(({ startedAt: _s, ...s }) => s),
  tried: { starts },
});

/** Success is green, failed red, pending yellow; steps the run never reached are grey. */
export type StepStatus = 'success' | 'failed' | 'pending' | 'notStarted' | 'skipped';

export const STEP_STATUS_LABEL: Readonly<Record<StepStatus, string>> = {
  success: 'Succeeded',
  failed: 'Failed',
  pending: 'Pending',
  notStarted: 'Not started',
  skipped: 'Skipped',
};

const RANK: Readonly<Record<StepStatus, number>> = { failed: 4, pending: 3, success: 2, skipped: 1, notStarted: 0 };

type Step = WorkflowStep & Record<string, unknown>;

/** A run of the steps inside a block: a branch's chosen path, or one pass of a loop. */
export interface BlockRun {
  readonly label: string;
  readonly prefix: string;
  readonly steps: readonly WorkflowStep[];
}

const entries = (run: InspectedRun): Map<string, RunStep> => new Map(run.steps.map((s) => [s.path, s]));

/** The paths a block's steps ran under: the branch taken, or every pass of a loop. */
export function blockRuns(step: WorkflowStep, path: string, run: InspectedRun): BlockRun[] {
  const st = step as Step;
  const log = entries(run);
  if (step.type === 'branch') {
    const choice = log.get(`${path}#choice`)?.output;
    if (typeof choice !== 'number') return [];
    const branches = (st['branches'] as { label?: string; steps: WorkflowStep[] }[] | undefined) ?? [];
    const chosen = choice >= 0 ? branches[choice] : undefined;
    const steps = choice >= 0 ? (chosen?.steps ?? []) : ((st['otherwise'] as WorkflowStep[] | undefined) ?? []);
    return [
      { label: choice >= 0 ? (chosen?.label ?? `Path ${String(choice + 1)}`) : 'Otherwise', prefix: `${path}/${String(choice)}/`, steps },
    ];
  }
  if (step.type === 'iterator') {
    const items = log.get(`${path}#items`)?.output;
    if (!Array.isArray(items)) return [];
    const steps = (st['steps'] as WorkflowStep[] | undefined) ?? [];
    return items.map((_, i) => ({ label: `Item ${String(i + 1)}`, prefix: `${path}[${String(i)}]/`, steps }));
  }
  return [];
}

/**
 * The status of every step the run could reach, by path. A block (branch or loop) takes the worst
 * status of the steps inside it; a step after the one that failed, or not on the path taken, is
 * skipped once the run has ended.
 */
export function stepStatuses(run: InspectedRun): Map<string, StepStatus> {
  const log = entries(run);
  const ended = run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled';
  const out = new Map<string, StepStatus>();
  const own = (path: string): StepStatus => {
    const e = log.get(path);
    if (run.error?.step === path || e?.status === 'failed') return 'failed';
    if (e?.status === 'done') return 'success';
    if (e?.status === 'started' || e?.status === 'waiting') return run.status === 'cancelled' ? 'skipped' : 'pending';
    return ended ? 'skipped' : 'notStarted';
  };
  const walk = (steps: readonly WorkflowStep[], prefix: string): StepStatus[] =>
    steps.map((step) => {
      const path = `${prefix}${step.id}`;
      let status = own(path);
      if (step.type === 'branch' || step.type === 'iterator') {
        const inner = blockRuns(step, path, run).flatMap((b) => walk(b.steps, b.prefix));
        const worst = inner.reduce<StepStatus | undefined>((w, x) => (w === undefined || RANK[x] > RANK[w] ? x : w), undefined);
        // A block is done once its own entry says so; until then what happens inside decides.
        if (worst !== undefined && (status !== 'success' || worst === 'failed')) status = worst;
        else if (status !== 'success' && log.has(`${path}#choice`)) status = 'pending';
      }
      out.set(path, status);
      return status;
    });
  walk(run.definition?.steps ?? [], '');
  return out;
}

/**
 * Where each step of the workflow stands in the run, by its id. A step inside a repeat ran once for
 * every item; it stands where it went worst, which is the one to look at.
 */
export function stepPlaces(statuses: ReadonlyMap<string, StepStatus>): Map<string, { path: string; status: StepStatus }> {
  const out = new Map<string, { path: string; status: StepStatus }>();
  for (const [path, status] of statuses) {
    const id = path.slice(path.lastIndexOf('/') + 1);
    const known = out.get(id);
    if (!known || RANK[status] > RANK[known.status]) out.set(id, { path, status });
  }
  return out;
}

/** A step of the run's workflow by its path (`branch/0/step`, `loop[2]/step`). */
export function stepAt(run: InspectedRun, path: string): WorkflowStep | undefined {
  const find = (steps: readonly WorkflowStep[], prefix: string): WorkflowStep | undefined => {
    for (const step of steps) {
      const p = `${prefix}${step.id}`;
      if (p === path) return step;
      if (path.startsWith(p))
        for (const b of blockRuns(step, p, run)) {
          const hit = find(b.steps, b.prefix);
          if (hit) return hit;
        }
    }
    return undefined;
  };
  return find(run.definition?.steps ?? [], '');
}

/** What a run's trigger gave the steps: the record, the request or item, the event. */
export function triggerData(run: InspectedRun): Record<string, unknown> {
  const t = run.trigger;
  const out: Record<string, unknown> = {};
  for (const k of ['record', 'records', 'before', 'payload', 'scheduledAt'] as const)
    if (t[k] !== undefined && t[k] !== null) out[k] = t[k];
  if (typeof t['event'] === 'string') out['happened'] = t['event'];
  return out;
}

/**
 * What a step could use when it ran: the trigger's data and the outputs of the steps before it
 * (by step id, as formulas name them), and the item of the loop it is in.
 */
export function contextOf(run: InspectedRun, path: string): { label: string; value: unknown }[] {
  const log = entries(run);
  const out: { label: string; value: unknown }[] = [{ label: 'Trigger', value: triggerData(run) }];
  const visit = (steps: readonly WorkflowStep[], prefix: string): boolean => {
    for (const step of steps) {
      const p = `${prefix}${step.id}`;
      if (p === path) return true;
      if (path.startsWith(`${p}/`) || path.startsWith(`${p}[`)) {
        for (const b of blockRuns(step, p, run))
          if (path.startsWith(b.prefix)) {
            if (step.type === 'iterator') {
              const items = log.get(`${p}#items`)?.output;
              const i = Number(/\[(\d+)\]\/$/.exec(b.prefix)?.[1] ?? 0);
              if (Array.isArray(items)) out.push({ label: `item (${b.label})`, value: items[i] });
            }
            return visit(b.steps, b.prefix);
          }
        return false;
      }
      const e = log.get(p);
      if (e?.status === 'done' && step.type !== 'branch' && step.type !== 'iterator') out.push({ label: step.id, value: e.output });
    }
    return false;
  };
  visit(run.definition?.steps ?? [], '');
  return out;
}

/** How long a step took, in words, when the journal knows. */
export function took(step: RunStep | undefined): string | undefined {
  if (step?.startedAt === undefined || step.status !== 'done') return undefined;
  const ms = new Date(step.at).getTime() - new Date(step.startedAt).getTime();
  if (ms < 1000) return `${String(Math.max(ms, 0))} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms < 3_600_000) return `${String(Math.round(ms / 60_000))} min`;
  return `${(ms / 3_600_000).toFixed(1)} h`;
}
