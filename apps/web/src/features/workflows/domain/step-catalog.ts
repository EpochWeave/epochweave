import {
  compareVersions,
  type ConnectorDefinition,
  type ConnectorParam,
  type WorkflowProps,
  type WorkflowStep,
  type WorkflowTrigger,
} from '@ew/shared/contracts';
import { STEP_LABEL, TRIGGER_LABEL, type FormStep } from './workflows';
import { type AvailableConnector } from '../../connectors';

/**
 * The step panel (ADR 0040): built-in steps by purpose, apps with their triggers and actions
 * grouped by domain, and one search across all of them.
 */

export interface BuiltinStep {
  readonly type: FormStep;
  readonly label: string;
  readonly hint: string;
}

/** Built-in steps by what people use them for, in the order the panel shows them. */
export const BUILTIN_GROUPS: readonly { readonly name: string; readonly steps: readonly BuiltinStep[] }[] = [
  {
    name: 'Records',
    steps: [
      { type: 'recordCreate', label: STEP_LABEL.recordCreate, hint: 'Add a record with values from earlier steps' },
      { type: 'recordUpdate', label: STEP_LABEL.recordUpdate, hint: 'Change fields of a record' },
      { type: 'recordUpsert', label: STEP_LABEL.recordUpsert, hint: 'Change the one that is there, or make it' },
      { type: 'recordTransition', label: STEP_LABEL.recordTransition, hint: 'Move it along its stages' },
      { type: 'recordFind', label: STEP_LABEL.recordFind, hint: 'Look records up by what their fields hold' },
      { type: 'recordGroups', label: STEP_LABEL.recordGroups, hint: 'Totals and counts, for each customer or of all' },
      { type: 'recordDelete', label: STEP_LABEL.recordDelete, hint: 'It stays in the history' },
    ],
  },
  {
    name: 'People',
    steps: [
      { type: 'approval', label: STEP_LABEL.approval, hint: 'Wait until someone approves or declines' },
      { type: 'share', label: STEP_LABEL.share, hint: 'Pick who is next, so that work is spread' },
      { type: 'form', label: STEP_LABEL.form, hint: 'Wait until someone answers your questions' },
      { type: 'notify', label: STEP_LABEL.notify, hint: 'Under their bell, and by email if they like' },
    ],
  },
  {
    name: 'Logic and timing',
    steps: [
      { type: 'branch', label: STEP_LABEL.branch, hint: 'Go one way or another by a condition' },
      { type: 'onlyIf', label: STEP_LABEL.onlyIf, hint: 'Leave the rest out unless something holds' },
      { type: 'iterator', label: STEP_LABEL.iterator, hint: 'Do the same with every record that was found' },
      { type: 'delay', label: STEP_LABEL.delay, hint: 'Pause for a while before going on' },
      { type: 'fail', label: STEP_LABEL.fail, hint: 'End the run here and say why' },
    ],
  },
  {
    name: 'AI and email',
    steps: [
      { type: 'aiAgent', label: STEP_LABEL.aiAgent, hint: 'Summaries, replies and notes from your data' },
      { type: 'sendEmail', label: STEP_LABEL.sendEmail, hint: 'Through one of your mail servers' },
    ],
  },
  {
    name: 'Web and code',
    steps: [
      { type: 'httpRequest', label: STEP_LABEL.httpRequest, hint: 'Any API by its address' },
      { type: 'code', label: STEP_LABEL.code, hint: 'A few lines of JavaScript, for what nothing else does' },
    ],
  },
];

/** Triggers that are not an app's, for the panel in trigger mode. */
export const BUILTIN_TRIGGERS: readonly { readonly type: Exclude<WorkflowTrigger['type'], 'connector'>; readonly label: string }[] = [
  { type: 'manual', label: TRIGGER_LABEL.manual },
  { type: 'recordEvent', label: TRIGGER_LABEL.recordEvent },
  { type: 'schedule', label: TRIGGER_LABEL.schedule },
  { type: 'webhook', label: TRIGGER_LABEL.webhook },
  { type: 'moduleEvent', label: TRIGGER_LABEL.moduleEvent },
];

type Action = ConnectorDefinition['actions'][number];
type Trigger = ConnectorDefinition['triggers'][number];

/** A connector's groups; definitions published before groups existed have none. */
export function groupsOf(def: ConnectorDefinition): ConnectorDefinition['groups'] {
  const groups: unknown = def.groups;
  return Array.isArray(groups) ? def.groups : [];
}

export interface Grouped<T> {
  readonly key: string;
  readonly name: string;
  readonly items: readonly T[];
}

/** Items in the connector's group order; ungrouped ones last, under "Other" (or alone, unnamed). */
export function grouped<T extends { group?: string | undefined }>(def: ConnectorDefinition, items: readonly T[]): Grouped<T>[] {
  const groups = groupsOf(def);
  const out: Grouped<T>[] = groups
    .map((g) => ({ key: g.key, name: g.name, items: items.filter((i) => i.group === g.key) }))
    .filter((g) => g.items.length > 0);
  const known = new Set(groups.map((g) => g.key));
  const rest = items.filter((i) => i.group === undefined || !known.has(i.group));
  if (rest.length > 0) out.push({ key: '', name: out.length > 0 ? 'Other' : '', items: rest });
  return out;
}

/** What a search finds: an app's action or trigger (with its group), or a built-in step or trigger. */
export type PanelHit =
  | { readonly kind: 'builtin'; readonly step: BuiltinStep; readonly group: string }
  | { readonly kind: 'builtinTrigger'; readonly type: Exclude<WorkflowTrigger['type'], 'connector'>; readonly label: string }
  | { readonly kind: 'action'; readonly app: AvailableConnector; readonly action: Action; readonly group?: string }
  | { readonly kind: 'trigger'; readonly app: AvailableConnector; readonly trigger: Trigger; readonly group?: string };

const words = (q: string): string[] =>
  q
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w !== '');

/** Every word of the query appears in the text (so "send message" finds Team Call › Message › Send). */
function matches(q: readonly string[], ...parts: (string | undefined)[]): boolean {
  const text = parts.filter(Boolean).join(' ').toLowerCase();
  return q.every((w) => text.includes(w));
}

/** Search apps, their groups and actions or triggers, and the built-in steps or triggers. */
export function searchPanel(
  query: string,
  apps: readonly AvailableConnector[],
  mode: 'step' | 'trigger',
  /** Apps the workspace has connected come first. */
  connected: (key: string) => boolean = () => false,
): PanelHit[] {
  const q = words(query);
  if (q.length === 0) return [];
  const hits: PanelHit[] = [];
  if (mode === 'step') {
    for (const g of BUILTIN_GROUPS)
      for (const step of g.steps) if (matches(q, step.label, step.hint, g.name)) hits.push({ kind: 'builtin', step, group: g.name });
  } else for (const t of BUILTIN_TRIGGERS) if (matches(q, t.label)) hits.push({ kind: 'builtinTrigger', type: t.type, label: t.label });
  for (const app of apps) {
    const d = app.definition;
    const groupName = (key: string | undefined) => groupsOf(d).find((g) => g.key === key)?.name;
    for (const trigger of d.triggers) {
      const group = groupName(trigger.group);
      if (matches(q, d.name, d.category, group, trigger.name, trigger.description))
        hits.push({ kind: 'trigger', app, trigger, ...(group !== undefined ? { group } : {}) });
    }
    if (mode === 'step')
      for (const action of d.actions) {
        const group = groupName(action.group);
        if (matches(q, d.name, d.category, group, action.name, action.description))
          hits.push({ kind: 'action', app, action, ...(group !== undefined ? { group } : {}) });
      }
  }
  // Triggers lead in trigger mode; in step mode actions lead and triggers follow.
  const rank = (h: PanelHit): number =>
    mode === 'trigger'
      ? h.kind === 'trigger' || h.kind === 'builtinTrigger'
        ? 0
        : 1
      : h.kind === 'builtin' || h.kind === 'action'
        ? 0
        : 1;
  const mine = (h: PanelHit): number => ((h.kind === 'action' || h.kind === 'trigger') && connected(h.app.definition.key) ? 0 : 1);
  return hits.sort((a, b) => rank(a) - rank(b) || mine(a) - mine(b)).slice(0, 60);
}

/** The newer published version a step could move to, if there is one. */
export function newerVersion(app: AvailableConnector | undefined, version: string | undefined): string | undefined {
  if (app === undefined || version === undefined || app.source !== 'platform') return undefined;
  return compareVersions(app.definition.version, version) > 0 ? app.definition.version : undefined;
}

/** What moving a step from one version of its action or trigger to another changes. */
export interface StepChange {
  readonly missing: boolean;
  readonly inputsAdded: readonly ConnectorParam[];
  readonly inputsRemoved: readonly ConnectorParam[];
  readonly requiredAdded: readonly ConnectorParam[];
  readonly resultsAdded: readonly ConnectorParam[];
  readonly resultsRemoved: readonly ConnectorParam[];
}

export function stepChange(
  before: { input: readonly ConnectorParam[]; output: readonly ConnectorParam[] } | undefined,
  after: { input: readonly ConnectorParam[]; output: readonly ConnectorParam[] } | undefined,
): StepChange {
  if (!after) return { missing: true, inputsAdded: [], inputsRemoved: [], requiredAdded: [], resultsAdded: [], resultsRemoved: [] };
  const was = before ?? { input: [], output: [] };
  const keys = (l: readonly ConnectorParam[]) => new Set(l.map((p) => p.key));
  const [bi, ai, bo, ao] = [keys(was.input), keys(after.input), keys(was.output), keys(after.output)];
  const inputsAdded = after.input.filter((p) => !bi.has(p.key));
  return {
    missing: false,
    inputsAdded,
    inputsRemoved: was.input.filter((p) => !ai.has(p.key)),
    requiredAdded: inputsAdded.filter((p) => p.required === true),
    resultsAdded: after.output.filter((p) => !bo.has(p.key)),
    resultsRemoved: was.output.filter((p) => !ao.has(p.key)),
  };
}

/** An action's or trigger's inputs and results, as stepChange compares them. */
export function shapeOf(
  x: Action | Trigger | undefined,
): { input: readonly ConnectorParam[]; output: readonly ConnectorParam[] } | undefined {
  if (!x) return undefined;
  if (x.kind === 'read' || x.kind === 'write') return { input: x.input, output: x.output?.fields ?? [] };
  return { input: x.input, output: (x as Trigger).output };
}

/** Connector steps and the trigger of a workflow that have a newer version to move to. */
export function outdated(
  w: WorkflowProps,
  apps: readonly AvailableConnector[],
): { readonly id: string; readonly connector: string; readonly version: string; readonly newer: string }[] {
  const out: { id: string; connector: string; version: string; newer: string }[] = [];
  const check = (id: string, o: Record<string, unknown>): void => {
    const key = o['connector'];
    const version = o['version'];
    if (typeof key !== 'string' || typeof version !== 'string') return;
    const newer = newerVersion(
      apps.find((a) => a.source === 'platform' && a.definition.key === key),
      version,
    );
    if (newer !== undefined) out.push({ id, connector: key, version, newer });
  };
  if (w.trigger.type === 'connector') check('trigger', w.trigger);
  const walk = (steps: readonly WorkflowStep[]): void => {
    for (const s of steps) {
      const st = s as WorkflowStep & Record<string, unknown>;
      if (s.type === 'connectorAction') check(s.id, st);
      if (Array.isArray(st['steps'])) walk(st['steps'] as WorkflowStep[]);
      if (Array.isArray(st['otherwise'])) walk(st['otherwise'] as WorkflowStep[]);
      if (Array.isArray(st['branches'])) for (const b of st['branches'] as { steps: WorkflowStep[] }[]) walk(b.steps);
    }
  };
  walk(w.steps);
  return out;
}
