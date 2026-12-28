import type { WorkflowProps, WorkflowStep } from '@ew/shared/contracts';
import { Button, cn, StatusBadge } from '@ew/ui/components';
import { Plus, Zap } from 'lucide-react';
import { Fragment, type ReactElement } from 'react';
import { useWorkspace } from '../../shared/workspace/workspace';
import { connectorLook, type AvailableConnector } from '../connectors/domain/connectors';
import { STEP_STATUS_LABEL, type StepStatus } from './domain/run-inspect';
import { newerVersion } from './domain/step-catalog';
import { STEP_LABEL, stepText, triggerText } from './domain/workflows';
import { ModuleTile } from '../../shared/ui/module-art';

/** What the canvas has selected: the trigger, or a step by its place. */
export type Selection = { kind: 'trigger' } | { kind: 'step'; index: number };

/** How a step went in the run being looked at. */
/** How a step went in the run being shown (ADR 0041): green, red, yellow, or grey. */
const STATUS_LOOK: Readonly<Record<StepStatus, { tone: 'settled' | 'refused' | 'attention' | 'neutral'; node: string }>> = {
  success: { tone: 'settled', node: 'border-settled bg-settled-soft' },
  failed: { tone: 'refused', node: 'border-refused bg-refused-soft' },
  pending: { tone: 'attention', node: 'border-attention bg-attention-soft' },
  notStarted: { tone: 'neutral', node: 'border-dashed border-rule opacity-70' },
  skipped: { tone: 'neutral', node: 'border-dashed border-rule opacity-60' },
};

/**
 * The workflow drawn top to bottom: its trigger, then its steps, joined by lines with a place to
 * add a step between any two. Selecting a card opens its settings beside the canvas.
 */
export function WorkflowCanvas({
  workflow,
  selected,
  onSelect,
  onAdd,
  statuses,
  readOnly,
  apps,
}: {
  workflow: WorkflowProps;
  selected: Selection | undefined;
  onSelect: (s: Selection) => void;
  /** Opens the step panel to add a step at this place (ADR 0040). */
  onAdd: (index: number) => void;
  /** The run being shown: each step's status by path, and the trigger's (ADR 0041). */
  statuses?: ReadonlyMap<string, StepStatus>;
  readOnly?: boolean;
  /** The apps on offer, for logos and newer versions of connector steps. */
  apps?: readonly AvailableConnector[];
}): ReactElement {
  const { meta } = useWorkspace();
  // A connector step or trigger reads as its app: logo, "App: Action", and its version.
  const appLook = (o: Record<string, unknown>, kind: 'action' | 'trigger') => {
    const key = typeof o['connector'] === 'string' ? o['connector'] : undefined;
    const app = apps?.find((a) => a.definition.key === key && a.source === 'platform') ?? apps?.find((a) => a.definition.key === key);
    if (!app) return undefined;
    const version = typeof o['version'] === 'string' ? o['version'] : undefined;
    const d = app.definition;
    const name =
      kind === 'action' ? d.actions.find((a) => a.key === o['action'])?.name : d.triggers.find((t) => t.key === o['trigger'])?.name;
    const newer = newerVersion(app, version);
    return {
      icon: <ModuleTile m={connectorLook(d)} size="sm" />,
      text: `${d.name}: ${name ?? (kind === 'action' ? 'choose an action' : 'choose a trigger')}`,
      detail: `${version !== undefined ? `Version ${version}` : 'Newest version'}${newer !== undefined ? `, ${newer} available` : ''}`,
      newer: newer !== undefined,
    };
  };
  const adder = (index: number): ReactElement => (
    <div className="flex flex-col items-center">
      <span className="h-4 w-px bg-rule" aria-hidden />
      {readOnly === true ? null : (
        <Button
          variant="outline"
          size="icon-sm"
          className="rounded-full bg-background"
          aria-label={`Add a step ${index === 0 ? 'first' : `after step ${String(index)}`}`}
          onClick={() => {
            onAdd(index);
          }}
        >
          <Plus aria-hidden />
        </Button>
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
        {...(() => {
          const look = workflow.trigger.type === 'connector' ? appLook(workflow.trigger, 'trigger') : undefined;
          return look
            ? { text: look.text, detail: look.detail, logo: look.icon, newer: look.newer }
            : { text: triggerText(meta, workflow.trigger) };
        })()}
        active={selected?.kind === 'trigger'}
        {...(statuses !== undefined ? { status: 'success' as const } : {})}
        onClick={() => {
          onSelect({ kind: 'trigger' });
        }}
      />
      {workflow.steps.map((s, i) => (
        <Fragment key={s.id}>
          {adder(i)}
          <Node
            title={STEP_LABEL[s.type]}
            {...(() => {
              const look = s.type === 'connectorAction' ? appLook(s, 'action') : undefined;
              return look
                ? { text: look.text, detail: look.detail, logo: look.icon, newer: look.newer }
                : { text: stepText(meta, s), detail: inner(s) };
            })()}
            status={statuses?.get(s.id)}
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
  logo,
  newer,
  active,
  status,
  onClick,
}: {
  title: string;
  text: string;
  detail?: string | undefined;
  icon?: ReactElement;
  /** An app's logo beside the text (connector steps). */
  logo?: ReactElement;
  /** A newer version of the step's app is out. */
  newer?: boolean;
  active: boolean;
  status?: StepStatus | undefined;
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
        status !== undefined ? STATUS_LOOK[status].node : 'border-rule',
        active ? (status !== undefined ? 'ring-2 ring-thread' : 'border-thread ring-1 ring-thread') : '',
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
          {icon}
          {title}
        </span>
        {status !== undefined ? <StatusBadge tone={STATUS_LOOK[status].tone}>{STEP_STATUS_LABEL[status]}</StatusBadge> : null}
      </span>
      <span className="flex items-center gap-2.5">
        {logo}
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm text-ink">{text}</span>
          {detail !== undefined ? (
            <span className={cn('text-xs', newer === true ? 'text-attention' : 'text-ink-muted')}>{detail}</span>
          ) : null}
        </span>
      </span>
    </button>
  );
}
