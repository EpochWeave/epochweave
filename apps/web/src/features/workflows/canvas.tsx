import type { WorkflowProps, WorkflowStep } from '@ew/shared/contracts';
import { Button, cn, StatusBadge } from '@ew/ui/components';
import { Plus, Zap } from 'lucide-react';
import { Fragment, type ReactElement } from 'react';
import { useWorkspace } from '../../shared/workspace/workspace';
import { STEP_STATUS_LABEL, type StepStatus } from './domain/run-inspect';
import { newerVersion } from './domain/step-catalog';
import { blocksOf, pathsOf, type Block, type Place } from './domain/step-tree';
import { STEP_LABEL, stepName, triggerText } from './domain/workflows';
import { STEP_ICON } from './step-icons';
import { ModuleTile } from '../../shared/ui/module-art';
import { connectorLook, type AvailableConnector } from '../connectors';

/** What the canvas has selected: the trigger, or a step by its id. */
export type Selection = { kind: 'trigger' } | { kind: 'step'; id: string };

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
 * add a step between any two. The paths of a choice stand side by side under it, and what is
 * repeated stands in a frame. Selecting a card opens its settings beside the canvas.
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
  onAdd: (at: Place) => void;
  /** The run being shown: each step's status by its id (ADR 0041). */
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
  const adder = ({ block, index }: Place, where: string | undefined, empty: boolean): ReactElement => {
    const label =
      where === undefined
        ? `Add a step ${index === 0 ? 'first' : `after step ${String(index)}`}`
        : `Add a step to ${where}, ${index === 0 ? 'first' : `after step ${String(index)}`}`;
    const add = (): void => {
      onAdd({ block, index });
    };
    return (
      <div className="flex flex-col items-center">
        <span className="h-4 w-px bg-rule" aria-hidden />
        {readOnly === true ? null : empty ? (
          <Button variant="outline" size="sm" className="bg-background" aria-label={label} onClick={add}>
            <Plus aria-hidden />
            Add a step
          </Button>
        ) : (
          <Button variant="outline" size="icon-sm" className="rounded-full bg-background" aria-label={label} onClick={add}>
            <Plus aria-hidden />
          </Button>
        )}
        <span className="h-4 w-px bg-rule" aria-hidden />
      </div>
    );
  };
  const list = (steps: readonly WorkflowStep[], block: Block, where?: string): ReactElement => (
    <>
      {steps.map((s, i) => (
        <Fragment key={s.id}>
          {adder({ block, index: i }, where, false)}
          <Node
            title={STEP_LABEL[s.type]}
            narrow={block !== 'workflow'}
            {...(() => {
              const look = s.type === 'connectorAction' ? appLook(s, 'action') : undefined;
              const Icon = STEP_ICON[s.type];
              return look
                ? { text: s.name ?? look.text, detail: look.detail, logo: look.icon, newer: look.newer }
                : { text: stepName(meta, s), icon: <Icon aria-hidden className="size-3.5" /> };
            })()}
            status={statuses?.get(s.id) ?? (statuses ? 'skipped' : undefined)}
            active={selected?.kind === 'step' && selected.id === s.id}
            onClick={() => {
              onSelect({ kind: 'step', id: s.id });
            }}
          />
          {lanes(s)}
        </Fragment>
      ))}
      {adder({ block, index: steps.length }, where, steps.length === 0 && block !== 'workflow')}
    </>
  );
  /** The steps inside a step: each path of a choice, or what is done with every item. */
  const lanes = (s: WorkflowStep): ReactElement | null => {
    const blocks = blocksOf(s);
    if (blocks.length === 0) return null;
    const nameOf = (path: number | 'otherwise' | 'items'): string =>
      path === 'items' ? 'For each item' : path === 'otherwise' ? 'Otherwise' : (pathsOf(s)[path]?.label ?? `Path ${String(path + 1)}`);
    return (
      <>
        <span className="h-4 w-px bg-rule" aria-hidden />
        <div className="flex items-stretch gap-3 max-lg:flex-col">
          {blocks.map((b) => (
            <section
              key={String(b.block.path)}
              aria-label={nameOf(b.block.path)}
              className="flex flex-col items-center rounded-xl border border-dashed border-ink-muted/40 bg-background/70 px-3 pt-2.5"
            >
              <h3 className="max-w-64 truncate text-sm font-medium text-ink">{nameOf(b.block.path)}</h3>
              {list(b.steps, b.block, nameOf(b.block.path))}
            </section>
          ))}
        </div>
      </>
    );
  };
  return (
    <div
      className="flex min-h-full w-max min-w-full flex-col items-center px-6 py-10 max-sm:px-3"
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
      {list(workflow.steps, 'workflow')}
    </div>
  );
}

function Node({
  title,
  text,
  detail,
  icon,
  logo,
  newer,
  narrow,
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
  /** Inside another step. */
  narrow?: boolean;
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
        narrow === true ? 'w-64' : 'w-80',
        'flex flex-col gap-1 rounded-lg border bg-background px-4 py-3 text-left shadow-sm transition-colors',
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
