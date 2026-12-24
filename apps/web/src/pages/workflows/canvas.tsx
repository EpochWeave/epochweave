import type { WorkflowProps, WorkflowStep } from '@ew/shared/contracts';
import { ActionMenu, Button, cn, StatusBadge } from '@ew/ui/components';
import { Plus, Zap } from 'lucide-react';
import { Fragment, type ReactElement } from 'react';
import { useWorkspace } from '../../app/workspace';
import { FORM_STEPS, STEP_LABEL, stepText, triggerText, type FormStep } from '../../domain/workflows';

/** What the canvas has selected: the trigger, or a step by its place. */
export type Selection = { kind: 'trigger' } | { kind: 'step'; index: number };

/** How a step went in the run being looked at. */
export type StepOutcome = 'done' | 'waiting' | 'failed';

const OUTCOME = {
  done: { tone: 'settled', label: 'Done' },
  waiting: { tone: 'attention', label: 'Waiting' },
  failed: { tone: 'refused', label: 'Failed' },
} as const;

/**
 * The workflow drawn top to bottom: its trigger, then its steps, joined by lines with a place to
 * add a step between any two. Selecting a card opens its settings beside the canvas.
 */
export function WorkflowCanvas({
  workflow,
  selected,
  onSelect,
  onAdd,
  outcomes,
  readOnly,
}: {
  workflow: WorkflowProps;
  selected: Selection | undefined;
  onSelect: (s: Selection) => void;
  onAdd: (index: number, type: FormStep | 'branch') => void;
  outcomes?: ReadonlyMap<string, StepOutcome>;
  readOnly?: boolean;
}): ReactElement {
  const { meta } = useWorkspace();
  const adder = (index: number): ReactElement => (
    <div className="flex flex-col items-center">
      <span className="h-4 w-px bg-rule" aria-hidden />
      {readOnly === true ? null : (
        <ActionMenu
          label={`Add a step ${index === 0 ? 'first' : `after step ${String(index)}`}`}
          align="start"
          trigger={
            <Button variant="outline" size="icon-sm" className="rounded-full bg-background">
              <Plus aria-hidden />
            </Button>
          }
          items={[
            ...FORM_STEPS.map((t) => ({
              label: STEP_LABEL[t],
              onSelect: () => {
                onAdd(index, t);
              },
            })),
            {
              label: STEP_LABEL.branch,
              separated: true,
              onSelect: () => {
                onAdd(index, 'branch');
              },
            },
          ]}
        />
      )}
      <span className="h-4 w-px bg-rule" aria-hidden />
    </div>
  );
  return (
    <div
      className="flex min-h-full flex-col items-center px-6 py-10"
      style={{ backgroundImage: 'radial-gradient(var(--color-rule) 1px, transparent 1px)', backgroundSize: '16px 16px' }}
    >
      <Node
        title="Trigger"
        icon={<Zap aria-hidden className="size-4 text-thread" />}
        text={triggerText(meta, workflow.trigger)}
        active={selected?.kind === 'trigger'}
        onClick={() => {
          onSelect({ kind: 'trigger' });
        }}
      />
      {workflow.steps.map((s, i) => (
        <Fragment key={s.id}>
          {adder(i)}
          <Node
            title={STEP_LABEL[s.type]}
            text={stepText(meta, s)}
            detail={inner(s)}
            outcome={outcomes?.get(s.id)}
            active={selected?.kind === 'step' && selected.index === i}
            onClick={() => {
              onSelect({ kind: 'step', index: i });
            }}
          />
        </Fragment>
      ))}
      {adder(workflow.steps.length)}
    </div>
  );
}

/** What a step holds inside it (paths of a branch, steps of a repeat). */
function inner(s: WorkflowStep): string | undefined {
  const st = s as WorkflowStep & Record<string, unknown>;
  if (s.type === 'branch') {
    const n = (st['branches'] as unknown[]).length + (st['otherwise'] !== undefined ? 1 : 0);
    return `${String(n)} path${n === 1 ? '' : 's'}`;
  }
  if (s.type === 'iterator') return `${String((st['steps'] as unknown[]).length)} steps for each item`;
  return undefined;
}

function Node({
  title,
  text,
  detail,
  icon,
  active,
  outcome,
  onClick,
}: {
  title: string;
  text: string;
  detail?: string | undefined;
  icon?: ReactElement;
  active: boolean;
  outcome?: StepOutcome | undefined;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex w-80 flex-col gap-1 rounded-lg border bg-background px-4 py-3 text-left shadow-sm transition-colors',
        'hover:border-ink-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
        active ? 'border-thread ring-1 ring-thread' : 'border-rule',
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
          {icon}
          {title}
        </span>
        {outcome !== undefined ? <StatusBadge tone={OUTCOME[outcome].tone}>{OUTCOME[outcome].label}</StatusBadge> : null}
      </span>
      <span className="text-sm text-ink">{text}</span>
      {detail !== undefined ? <span className="text-xs text-ink-muted">{detail}</span> : null}
    </button>
  );
}
