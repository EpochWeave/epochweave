import type { ConnectionAbilities, ConnectorDefinition, WorkflowTrigger } from '@ew/shared/contracts';
import { Input, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, StatusBadge, cn } from '@ew/ui/components';
import {
  ArrowLeft,
  Bell,
  Blocks,
  Bot,
  Clock,
  Globe,
  GitBranch,
  Mail,
  MousePointerClick,
  OctagonX,
  Radio,
  Repeat,
  Search,
  ShieldCheck,
  Table2,
  Webhook,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactElement, type ReactNode } from 'react';
import { BUILTIN_GROUPS, BUILTIN_TRIGGERS, grouped, searchPanel, type BuiltinStep, type PanelHit } from './domain/step-catalog';
import { ModuleTile } from '../../shared/ui/module-art';
import { CATEGORY_LABEL, connectorLook, type AvailableConnector } from '../connectors';

type Action = ConnectorDefinition['actions'][number];
type Trigger = ConnectorDefinition['triggers'][number];

/** What someone picked in the panel. */
export type PanelPick =
  | { readonly kind: 'builtin'; readonly type: BuiltinStep['type'] }
  | { readonly kind: 'builtinTrigger'; readonly type: Exclude<WorkflowTrigger['type'], 'connector'> }
  | { readonly kind: 'action'; readonly app: AvailableConnector; readonly action: Action }
  | { readonly kind: 'trigger'; readonly app: AvailableConnector; readonly trigger: Trigger };

const STEP_ICON: Readonly<Record<BuiltinStep['type'], LucideIcon>> = {
  recordCreate: Table2,
  recordUpdate: Table2,
  recordTransition: Table2,
  recordFind: Search,
  iterator: Repeat,
  fail: OctagonX,
  approval: ShieldCheck,
  branch: GitBranch,
  delay: Clock,
  aiAgent: Bot,
  notify: Bell,
  sendEmail: Mail,
  httpRequest: Globe,
  connectorAction: Blocks,
};
const TRIGGER_ICON: Readonly<Record<Exclude<WorkflowTrigger['type'], 'connector'>, LucideIcon>> = {
  manual: MousePointerClick,
  recordEvent: Table2,
  schedule: Clock,
  webhook: Webhook,
  moduleEvent: Radio,
};

/**
 * The step panel (ADR 0040): what can come next (or start the workflow), in a side panel. Built-in
 * steps by purpose and apps with their logos; an app shows its triggers, then its actions grouped
 * by domain. One search finds apps, groups and actions.
 */
export function StepPanel({
  open,
  mode,
  apps,
  abilities,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  mode: 'step' | 'trigger';
  apps: readonly AvailableConnector[];
  abilities: readonly ConnectionAbilities[];
  onOpenChange: (open: boolean) => void;
  onPick: (p: PanelPick) => void;
}): ReactElement {
  const [query, setQuery] = useState('');
  const [appKey, setAppKey] = useState<string | undefined>(undefined);
  const close = (o: boolean): void => {
    if (!o) {
      setQuery('');
      setAppKey(undefined);
    }
    onOpenChange(o);
  };
  const pick = (p: PanelPick): void => {
    onPick(p);
    close(false);
  };
  // Apps with something to offer here: actions for steps, triggers for the start.
  const offered = apps.filter((a) => (mode === 'step' ? a.definition.actions.length > 0 : a.definition.triggers.length > 0));
  const app = offered.find((a) => `${a.source}:${a.definition.key}` === appKey);
  const connected = (a: AvailableConnector): number => abilities.filter((x) => x.connector.key === a.definition.key).length;
  const hits = searchPanel(query, app ? [app] : offered, mode, (key) => abilities.some((x) => x.connector.key === key)).filter(
    (h) => !app || h.kind === 'action' || h.kind === 'trigger',
  );
  const title = mode === 'step' ? 'What happens next?' : 'What starts this workflow?';

  return (
    <Sheet open={open} onOpenChange={close}>
      <SheetContent side="right" className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[440px]">
        <SheetHeader className="gap-3 border-b border-rule px-5 py-4">
          {app ? (
            <button
              type="button"
              className="flex items-center gap-1.5 self-start text-sm text-ink-muted hover:text-ink"
              onClick={() => {
                setAppKey(undefined);
                setQuery('');
              }}
            >
              <ArrowLeft aria-hidden className="size-4" />
              All steps
            </button>
          ) : null}
          {app ? (
            <div className="flex items-center gap-3">
              <ModuleTile m={connectorLook(app.definition)} size="md" />
              <div className="min-w-0">
                <SheetTitle className="text-base">{app.definition.name}</SheetTitle>
                <SheetDescription className="line-clamp-2">{app.definition.summary}</SheetDescription>
              </div>
            </div>
          ) : (
            <>
              <SheetTitle className="text-base">{title}</SheetTitle>
              <SheetDescription className="sr-only">Search or browse steps and apps</SheetDescription>
            </>
          )}
          <label className="relative block">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-muted" />
            <Input
              aria-label={app ? `Search ${app.definition.name}` : 'Search steps and apps'}
              placeholder={app ? `Search ${app.definition.name}` : mode === 'step' ? 'Search, such as send message' : 'Search triggers'}
              className="pl-8"
              value={query}
              autoFocus
              onChange={(e) => {
                setQuery(e.target.value);
              }}
            />
          </label>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {query.trim() !== '' ? (
            <Hits hits={hits} pick={pick} query={query} />
          ) : app ? (
            <AppView app={app} mode={mode} connected={connected(app)} pick={pick} />
          ) : (
            <Home
              mode={mode}
              apps={offered}
              connected={connected}
              pick={pick}
              open={(a) => {
                setAppKey(`${a.source}:${a.definition.key}`);
              }}
            />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section className="flex flex-col gap-0.5 pb-3">
      {title !== '' ? <h3 className="px-2 pt-1 pb-1 text-xs font-medium text-ink-muted">{title}</h3> : null}
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}

function Row({
  icon,
  label,
  hint,
  end,
  tone,
  onClick,
}: {
  icon: ReactNode;
  label: ReactNode;
  hint?: string | undefined;
  end?: ReactNode;
  tone?: 'danger';
  onClick: () => void;
}): ReactElement {
  return (
    <li>
      <button
        type="button"
        className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onClick={onClick}
      >
        {icon}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn('truncate text-sm font-medium', tone === 'danger' ? 'text-refused' : 'text-ink')}>{label}</span>
          {hint !== undefined && hint !== '' ? <span className="line-clamp-1 text-xs text-ink-muted">{hint}</span> : null}
        </span>
        {end}
      </button>
    </li>
  );
}

function IconBox({ icon: Icon, accent }: { icon: LucideIcon; accent?: boolean }): ReactElement {
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-8 shrink-0 place-items-center rounded-lg',
        accent === true ? 'bg-thread-soft text-thread' : 'bg-muted text-ink-muted',
      )}
    >
      <Icon className="size-4" />
    </span>
  );
}

function Home({
  mode,
  apps,
  connected,
  pick,
  open,
}: {
  mode: 'step' | 'trigger';
  apps: readonly AvailableConnector[];
  connected: (a: AvailableConnector) => number;
  pick: (p: PanelPick) => void;
  open: (a: AvailableConnector) => void;
}): ReactElement {
  const sorted = [...apps].sort(
    (a, b) =>
      Number(connected(b) > 0) - Number(connected(a) > 0) ||
      Number(b.featured === true) - Number(a.featured === true) ||
      a.definition.name.localeCompare(b.definition.name),
  );
  return (
    <>
      {mode === 'step' ? (
        BUILTIN_GROUPS.map((g) => (
          <Section key={g.name} title={g.name}>
            {g.steps.map((s) => (
              <Row
                key={s.type}
                icon={<IconBox icon={STEP_ICON[s.type]} />}
                label={s.label}
                hint={s.hint}
                onClick={() => {
                  pick({ kind: 'builtin', type: s.type });
                }}
              />
            ))}
          </Section>
        ))
      ) : (
        <Section title="Built in">
          {BUILTIN_TRIGGERS.map((t) => (
            <Row
              key={t.type}
              icon={<IconBox icon={TRIGGER_ICON[t.type]} accent />}
              label={t.label}
              onClick={() => {
                pick({ kind: 'builtinTrigger', type: t.type });
              }}
            />
          ))}
        </Section>
      )}
      <Section title="Apps">
        {sorted.map((a) => {
          const d = a.definition;
          const n = connected(a);
          return (
            <Row
              key={`${a.source}:${d.key}`}
              icon={<ModuleTile m={connectorLook(d)} size="sm" />}
              label={d.name}
              hint={[
                CATEGORY_LABEL[d.category] ?? d.category,
                mode === 'step' ? `${String(d.actions.length)} actions` : `${String(d.triggers.length)} triggers`,
              ].join(', ')}
              end={n > 0 ? <StatusBadge tone="settled">Connected</StatusBadge> : null}
              onClick={() => {
                open(a);
              }}
            />
          );
        })}
        {sorted.length === 0 ? (
          <li className="px-2 py-2 text-sm text-ink-muted">
            {mode === 'step' ? 'No apps yet. Apps appear here once EpochWeave publishes them.' : 'No app has triggers yet.'}
          </li>
        ) : null}
      </Section>
    </>
  );
}

function AppView({
  app,
  mode,
  connected,
  pick,
}: {
  app: AvailableConnector;
  mode: 'step' | 'trigger';
  connected: number;
  pick: (p: PanelPick) => void;
}): ReactElement {
  const d = app.definition;
  return (
    <>
      {connected === 0 ? (
        <p className="mx-2 mb-3 rounded-lg bg-muted px-3 py-2 text-xs text-ink-muted">
          Not connected yet. Pick what you need; the step asks you to connect {d.name}.
        </p>
      ) : null}
      {mode === 'trigger' || d.triggers.length > 0
        ? grouped(d, d.triggers).map((g) => (
            <Section key={`t-${g.key}`} title={g.name !== '' ? `Triggers: ${g.name}` : 'Triggers'}>
              {g.items.map((t) => (
                <Row
                  key={t.key}
                  icon={<IconBox icon={Zap} accent />}
                  label={t.name}
                  hint={t.description ?? (t.kind === 'webhook' ? `${d.name} sends it as it happens` : 'Checked every few minutes')}
                  end={mode === 'step' ? <span className="text-xs text-ink-muted">Starts the workflow</span> : null}
                  onClick={() => {
                    pick({ kind: 'trigger', app, trigger: t });
                  }}
                />
              ))}
            </Section>
          ))
        : null}
      {mode === 'step'
        ? grouped(d, d.actions).map((g) => (
            <Section key={`a-${g.key}`} title={g.name !== '' ? g.name : 'Actions'}>
              {g.items.map((a) => (
                <Row
                  key={a.key}
                  icon={<ModuleTile m={connectorLook(d)} size="sm" />}
                  label={a.name}
                  hint={a.description ?? (a.kind === 'read' ? 'Looks up, changes nothing' : undefined)}
                  {...(a.destructive === true ? { tone: 'danger' as const } : {})}
                  onClick={() => {
                    pick({ kind: 'action', app, action: a });
                  }}
                />
              ))}
            </Section>
          ))
        : null}
    </>
  );
}

function Hits({ hits, pick, query }: { hits: readonly PanelHit[]; pick: (p: PanelPick) => void; query: string }): ReactElement {
  if (hits.length === 0) return <p className="px-2 py-2 text-sm text-ink-muted">Nothing matches “{query}”.</p>;
  return (
    <Section title="">
      {hits.map((h) => {
        if (h.kind === 'builtin')
          return (
            <Row
              key={`b-${h.step.type}`}
              icon={<IconBox icon={STEP_ICON[h.step.type]} />}
              label={h.step.label}
              hint={h.group}
              onClick={() => {
                pick({ kind: 'builtin', type: h.step.type });
              }}
            />
          );
        if (h.kind === 'builtinTrigger')
          return (
            <Row
              key={`bt-${h.type}`}
              icon={<IconBox icon={TRIGGER_ICON[h.type]} accent />}
              label={h.label}
              hint="Built in"
              onClick={() => {
                pick({ kind: 'builtinTrigger', type: h.type });
              }}
            />
          );
        const d = h.app.definition;
        const path = [d.name, h.group].filter(Boolean).join(' › ');
        if (h.kind === 'trigger')
          return (
            <Row
              key={`t-${d.key}-${h.trigger.key}`}
              icon={<IconBox icon={Zap} accent />}
              label={h.trigger.name}
              hint={`${path}, starts the workflow`}
              onClick={() => {
                pick({ kind: 'trigger', app: h.app, trigger: h.trigger });
              }}
            />
          );
        return (
          <Row
            key={`a-${d.key}-${h.action.key}`}
            icon={<ModuleTile m={connectorLook(d)} size="sm" />}
            label={h.action.name}
            hint={path}
            {...(h.action.destructive === true ? { tone: 'danger' as const } : {})}
            onClick={() => {
              pick({ kind: 'action', app: h.app, action: h.action });
            }}
          />
        );
      })}
    </Section>
  );
}
