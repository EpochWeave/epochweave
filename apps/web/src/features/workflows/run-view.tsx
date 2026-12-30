import type { WorkflowStep } from '@ew/shared/contracts';
import { Button, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger, cn, useToast } from '@ew/ui/components';
import { ArrowLeft, X } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { useWorkspace } from '../../shared/workspace/workspace';
import {
  blockRuns,
  contextOf,
  STEP_STATUS_LABEL,
  stepAt,
  took,
  triggerData,
  type InspectedRun,
  type StepStatus,
} from './domain/run-inspect';
import { TryAgain } from './try-again';
import { RUN_LABEL, RUN_TONE } from './domain/runs';
import { STEP_LABEL, stepName, stepText, triggerText } from './domain/workflows';
import { JsonView } from './json-view';
import { formatMoment } from '../../shared/format/dates';

const WITHHELD = 'Your role does not see every field, so what steps read and wrote is left out.';
const TONE: Readonly<Record<StepStatus, 'settled' | 'refused' | 'attention' | 'neutral'>> = {
  success: 'settled',
  failed: 'refused',
  pending: 'attention',
  notStarted: 'neutral',
  skipped: 'neutral',
};
const DOT: Readonly<Record<StepStatus, string>> = {
  success: 'bg-dot-settled',
  failed: 'bg-dot-refused',
  pending: 'bg-dot-attention',
  notStarted: 'bg-rule',
  skipped: 'bg-rule',
};

/** Above the canvas while a run is shown: when it ran, how it ended, and the way back. */
export function RunBar({ run, onClose }: { run: InspectedRun; onClose: () => void }): ReactElement {
  const { meta, settings } = useWorkspace();
  const when = (at: string): string => formatMoment(at, settings.timeZone, 'exact');
  const failedAt = run.error?.step !== undefined ? stepAt(run, run.error.step) : undefined;
  if (run.tried)
    return (
      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule bg-sunken px-4 py-2 text-sm"
        role="region"
        aria-label="Try"
      >
        <StatusBadge tone={!run.tried.starts ? 'neutral' : run.status === 'failed' ? 'refused' : 'settled'}>
          {!run.tried.starts ? 'Would not start' : run.status === 'failed' ? 'Would fail' : 'Works'}
        </StatusBadge>
        {!run.tried.starts ? (
          <span>The condition of the trigger does not hold for this record.</span>
        ) : run.error ? (
          <span className="min-w-0 text-refused">
            {failedAt ? `${stepName(meta, failedAt)}: ` : ''}
            {run.error.message}
          </span>
        ) : (
          <span>Select a step to see what it would do.</span>
        )}
        <span className="text-ink-muted">Nothing was saved or sent.</span>
        <Button variant="ghost" size="sm" className="ml-auto" onClick={onClose}>
          <X aria-hidden />
          Back to editing
        </Button>
      </div>
    );
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-rule bg-sunken px-4 py-2 text-sm" role="region" aria-label="Run">
      <StatusBadge tone={RUN_TONE[run.status]}>{RUN_LABEL[run.status]}</StatusBadge>
      <span className="text-ink">Run started {when(run.startedAt)}</span>
      {run.finishedAt !== undefined ? <span className="text-ink-muted">ended {when(run.finishedAt)}</span> : null}
      {run.error ? (
        <span className="min-w-0 truncate text-refused">
          {failedAt ? `${STEP_LABEL[failedAt.type]} (${failedAt.id}) failed: ` : ''}
          {run.error.message}
        </span>
      ) : null}
      {run.status === 'running' || run.status === 'waiting' ? <span className="text-ink-muted">Updates as it goes</span> : null}
      <span className="ml-auto" />
      {run.status === 'failed' ? <TryAgain run={run.id} /> : null}
      <Button variant="ghost" size="sm" onClick={onClose}>
        <X aria-hidden />
        Back to editing
      </Button>
    </div>
  );
}

/** One step of the run: what it does, what it was given, what it gave (ADR 0041). */
export function RunStepPanel({
  run,
  path,
  statuses,
  onSelect,
}: {
  run: InspectedRun;
  path: string;
  statuses: ReadonlyMap<string, StepStatus>;
  onSelect: (path: string) => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const toast = useToast();
  const copy = (text: string): void => {
    void navigator.clipboard.writeText(text).then(() => {
      toast({ tone: 'neutral', message: 'Copied' });
    });
  };
  if (path === 'trigger')
    return (
      <div className="flex flex-col gap-3 py-4">
        <div>
          <p className="text-xs font-medium text-ink-muted">Trigger</p>
          <p className="text-sm font-medium">{run.definition ? triggerText(meta, run.definition.trigger) : 'Trigger'}</p>
        </div>
        {run.tried ? (
          <p className="rounded-lg bg-sunken px-3 py-2 text-sm text-ink-muted">
            Approvals counted as given, questions as answered with examples, and waits as over. What a record works out when it is saved,
            such as a total, is still empty.
          </p>
        ) : null}
        {Object.keys(triggerData(run)).length > 0 ? (
          <>
            <p className="text-xs text-ink-muted">What the run started with; later steps use it by these names.</p>
            <JsonView value={triggerData(run)} label="trigger" onCopy={copy} />
          </>
        ) : (
          <p className="text-sm text-ink-muted">Started by hand, with nothing passed in.</p>
        )}
      </div>
    );
  const step = stepAt(run, path);
  if (!step) return <p className="py-4 text-sm text-ink-muted">This step is not in the workflow the run used.</p>;
  return <StepDetail key={path} run={run} path={path} step={step} statuses={statuses} onSelect={onSelect} copy={copy} />;
}

function StepDetail({
  run,
  path,
  step,
  statuses,
  onSelect,
  copy,
}: {
  run: InspectedRun;
  path: string;
  step: WorkflowStep;
  statuses: ReadonlyMap<string, StepStatus>;
  onSelect: (path: string) => void;
  copy: (text: string) => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const entry = run.steps.find((s) => s.path === path);
  const status = statuses.get(path) ?? 'notStarted';
  const [tab, setTab] = useState(status === 'notStarted' || status === 'skipped' ? 'step' : 'output');
  const parent = parentOf(path);
  const parentStep = parent !== undefined ? stepAt(run, parent) : undefined;
  const blocks = blockRuns(step, path, run);
  const duration = took(entry);
  const reached = status !== 'notStarted' && status !== 'skipped';
  return (
    <div className="flex flex-col gap-3 py-4">
      {parentStep && parent !== undefined ? (
        <button
          type="button"
          className="flex items-center gap-1 self-start text-xs text-ink-muted hover:text-ink"
          onClick={() => {
            onSelect(parent);
          }}
        >
          <ArrowLeft aria-hidden className="size-3.5" />
          {STEP_LABEL[parentStep.type]} ({parentStep.id})
        </button>
      ) : null}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium text-ink-muted">
            {STEP_LABEL[step.type]} ({step.id})
          </p>
          <p className="text-sm font-medium">{stepText(meta, step)}</p>
          {duration !== undefined ? <p className="text-xs text-ink-muted">Took {duration}</p> : null}
        </div>
        <StatusBadge tone={TONE[status]}>{STEP_STATUS_LABEL[status]}</StatusBadge>
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList variant="line" aria-label="Step in this run">
          <TabsTrigger value="step">Step</TabsTrigger>
          <TabsTrigger value="input">Input</TabsTrigger>
          <TabsTrigger value="output">Output</TabsTrigger>
        </TabsList>
        <TabsContent value="step" className="flex flex-col gap-2 py-3">
          <p className="text-xs text-ink-muted">How the step was set up when this run started.</p>
          <JsonView value={settingsOf(step)} label={step.id} open={1} onCopy={copy} />
        </TabsContent>
        <TabsContent value="input" className="flex flex-col gap-3 py-3">
          <section className="flex flex-col gap-1.5">
            <h3 className="text-xs font-medium text-ink-muted">What it was given</h3>
            {entry?.input !== undefined ? (
              <JsonView value={entry.input} label="input" onCopy={copy} />
            ) : (
              <p className="text-sm text-ink-muted">
                {!reached
                  ? 'The run did not reach this step.'
                  : run.withheld === true
                    ? WITHHELD
                    : 'This run started before inputs were kept.'}
              </p>
            )}
          </section>
          <section className="flex flex-col gap-1.5">
            <h3 className="text-xs font-medium text-ink-muted">What it could use</h3>
            {contextOf(run, path).map((c) => (
              <JsonView key={c.label} value={c.value} label={c.label} open={1} />
            ))}
          </section>
        </TabsContent>
        <TabsContent value="output" className="flex flex-col gap-2 py-3">
          {entry?.error || (status === 'failed' && run.error) ? (
            <div className="flex flex-col gap-2 rounded-lg border border-refused bg-refused-soft p-3">
              <p className="text-sm font-medium text-refused">{entry?.error?.message ?? run.error?.message}</p>
              <p className="text-xs text-ink-muted">{entry?.error?.code ?? run.error?.code}</p>
              {entry?.error?.details !== undefined ? <JsonView value={entry.error.details} label="details" /> : null}
            </div>
          ) : entry?.status === 'done' && run.withheld === true ? (
            <p className="text-sm text-ink-muted">{WITHHELD}</p>
          ) : entry?.status === 'done' ? (
            <JsonView value={entry.output} label="output" onCopy={copy} />
          ) : status === 'pending' ? (
            <p className="text-sm text-attention">{entry?.status === 'waiting' ? 'Waiting: it has not finished yet.' : 'Running now.'}</p>
          ) : (
            <p className="text-sm text-ink-muted">{status === 'skipped' ? 'Skipped in this run.' : 'Not reached yet.'}</p>
          )}
        </TabsContent>
      </Tabs>
      {blocks.length > 0 ? (
        <section className="flex flex-col gap-2 border-t border-rule pt-3">
          <h3 className="text-xs font-medium text-ink-muted">Inside</h3>
          {blocks.map((b) => (
            <div key={b.prefix} className="flex flex-col gap-1">
              <p className="text-xs text-ink-muted">{b.label}</p>
              <ul className="flex flex-col">
                {b.steps.map((child) => {
                  const p = `${b.prefix}${child.id}`;
                  const st = statuses.get(p) ?? 'notStarted';
                  return (
                    <li key={p}>
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                        onClick={() => {
                          onSelect(p);
                        }}
                      >
                        <span aria-hidden className={cn('size-2 shrink-0 rounded-full', DOT[st])} />
                        <span className="min-w-0 flex-1 truncate">
                          {STEP_LABEL[child.type]}: {stepText(meta, child)}
                        </span>
                        <span className="text-xs text-ink-muted">{STEP_STATUS_LABEL[st]}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
      ) : step.type === 'branch' || step.type === 'iterator' ? (
        <p className="text-xs text-ink-muted">The run has not gone inside yet.</p>
      ) : null}
    </div>
  );
}

/** The block a nested step runs in: `decide/0/each[1]/mark` is in `decide/0/each`. */
export function parentOf(path: string): string | undefined {
  const i = path.lastIndexOf('/');
  if (i < 0) return undefined;
  return path
    .slice(0, i)
    .replace(/\/-?\d+$/, '')
    .replace(/\[\d+\]$/, '');
}

/** A step's own settings, without the steps nested in it (they are listed under Inside). */
function settingsOf(step: WorkflowStep): Record<string, unknown> {
  const { steps: _s, branches, otherwise: _o, ...rest } = step as WorkflowStep & Record<string, unknown>;
  return Array.isArray(branches)
    ? { ...rest, paths: (branches as { when: string; label?: string }[]).map((b) => b.label ?? b.when) }
    : rest;
}
