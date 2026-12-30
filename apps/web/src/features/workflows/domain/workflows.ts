import type { WorkflowProps, WorkflowStep, WorkflowTrigger, WorkflowValue } from '@ew/shared/contracts';
import { isFileField } from '../../../shared/format/files';
import type { WorkspaceMeta } from '../../../shared/metadata/metadata';

/** Steps the editor builds with a form; any other step is edited as JSON. */
export const FORM_STEPS = [
  'recordCreate',
  'recordUpdate',
  'recordTransition',
  'approval',
  'delay',
  'notify',
  'sendEmail',
  'connectorAction',
  'aiAgent',
  'httpRequest',
] as const;
export type FormStep = (typeof FORM_STEPS)[number];

export const STEP_LABEL: Readonly<Record<WorkflowStep['type'], string>> = {
  recordCreate: 'Create a record',
  recordUpdate: 'Update a record',
  recordTransition: 'Move a record to another stage',
  recordFind: 'Find records',
  recordGroups: 'Add up records',
  command: 'Run a command',
  branch: 'Choose a path',
  iterator: 'Repeat for each item',
  delay: 'Wait',
  fail: 'Stop with a message',
  approval: 'Ask for approval',
  form: 'Ask for information',
  notify: 'Notify people',
  sendEmail: 'Send an email',
  sendMessage: 'Send a message',
  httpRequest: 'Call a web API',
  code: 'Run code',
  extension: 'Run a module step',
  publishEvent: 'Publish a module event',
  aiAgent: 'Write text with AI',
  connectorAction: 'Use a connection',
};

export const TRIGGER_LABEL: Readonly<Record<WorkflowTrigger['type'], string>> = {
  recordEvent: 'When a record changes',
  manual: 'When someone runs it',
  schedule: 'On a schedule',
  webhook: 'When another system calls it',
  moduleEvent: 'When a module reports an event',
  connector: 'When something happens in a connected service',
};

const RECORD_EVENT_LABEL: Readonly<Record<'created' | 'updated' | 'deleted' | 'restored' | 'transitioned', string>> = {
  created: 'is created',
  updated: 'is updated',
  deleted: 'is deleted',
  restored: 'is restored',
  transitioned: 'changes stage',
};

/** A value typed by a person: a formula, or a literal. */
export function isFormula(v: WorkflowValue | undefined): v is { $formula: string } {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && typeof (v as { $formula?: unknown }).$formula === 'string';
}

/** What an input box shows for a value. */
export function valueText(v: WorkflowValue | undefined): string {
  if (v === undefined || v === null) return '';
  if (isFormula(v)) return v.$formula;
  return typeof v === 'string' ? v : JSON.stringify(v);
}

/** The value an input box holds: a formula when asked, else the text (numbers and true/false as such). */
export function valueFrom(text: string, formula: boolean): WorkflowValue | undefined {
  if (text.trim() === '') return undefined;
  if (formula) return { $formula: text };
  if (/^-?\d+(\.\d+)?$/.test(text.trim())) return Number(text.trim());
  if (text === 'true' || text === 'false') return text === 'true';
  return text;
}

function objectLabel(meta: WorkspaceMeta, key: string | undefined, plural = false): string {
  const o = key !== undefined ? meta.object(key) : undefined;
  if (!o) return key ?? 'a record';
  return plural ? o.props.labelPlural : o.props.labelSingular;
}

const a = (noun: string): string => `${/^[aeio]/i.test(noun) ? 'an' : 'a'} ${noun}`;

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** A schedule in words where it is a plain one ("Every weekday at 08:00"); undefined for the rest. */
export function scheduleText(cron: string): string | undefined {
  const [minute = '', hour = '', date = '', month = '', day = ''] = cron.trim().split(/\s+/);
  if (month !== '*') return undefined;
  const everyDay = date === '*' && day === '*';
  const step = /^\*\/(\d+)$/.exec(minute)?.[1];
  if (step !== undefined && hour === '*' && everyDay) return `Every ${step} minutes`;
  if (!/^\d+$/.test(minute)) return undefined;
  if (hour === '*' && everyDay) return 'Every hour';
  if (!/^\d+$/.test(hour)) return undefined;
  const at = `at ${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
  if (everyDay) return `Every day ${at}`;
  if (date === '*' && day === '1-5') return `Every weekday ${at}`;
  if (date === '*' && /^[0-7]$/.test(day)) return `Every ${DAYS[Number(day)] ?? ''} ${at}`;
  if (day === '*' && /^\d+$/.test(date)) return `On day ${date} of each month ${at}`;
  return undefined;
}

/** The trigger in words: "When a Lease is created". */
export function triggerText(meta: WorkspaceMeta, t: WorkflowTrigger): string {
  switch (t.type) {
    case 'recordEvent':
      return `When ${a(objectLabel(meta, t.object).toLowerCase())} ${RECORD_EVENT_LABEL[t.event]}${t.condition !== undefined ? ' (with a condition)' : ''}`;
    case 'manual':
      return t.object !== undefined ? `Run by hand on ${a(objectLabel(meta, t.object).toLowerCase())}` : 'Run by hand';
    case 'schedule':
      return `${scheduleText(t.cron) ?? `On the schedule ${t.cron}`}${t.timeZone !== undefined ? ` (${t.timeZone})` : ''}`;
    case 'webhook':
      return `When a signed request arrives at /${t.path}`;
    case 'moduleEvent': {
      const e = meta.events().find((x) => `${x.type}@${String(x.version)}` === t.event);
      return `When ${e?.description?.replace(/\.$/, '').toLowerCase() ?? t.event}`;
    }
    case 'connector':
      return t.connection === '' ? 'When something happens in a connected service' : `When ${t.trigger} happens in ${t.connection}`;
  }
}

/** One line about a step, for the list. */
export function stepText(meta: WorkspaceMeta, s: WorkflowStep): string {
  const st = s as WorkflowStep & Record<string, unknown>;
  const object = typeof st['object'] === 'string' ? st['object'] : undefined;
  switch (s.type) {
    case 'recordCreate':
      return `Create a ${objectLabel(meta, object).toLowerCase()}`;
    case 'recordUpdate':
      return `Update a ${objectLabel(meta, object).toLowerCase()}`;
    case 'recordTransition':
      return `Move a ${objectLabel(meta, object).toLowerCase()}: ${String(st['event'])}`;
    case 'approval':
      return `Ask for approval: ${String(st['title'])}`;
    case 'delay':
      return typeof st['for'] === 'string' ? `Wait ${durationText(st['for'])}` : 'Wait until a date';
    case 'notify':
      return `Notify people: ${valueText(st['title'] as WorkflowValue)}`;
    case 'sendEmail':
      return `Send an email: ${valueText(st['subject'] as WorkflowValue)}`;
    case 'httpRequest':
      return `Call ${String(st['connection'])}: ${String(st['method'])} ${valueText(st['path'] as WorkflowValue)}`;
    case 'connectorAction':
      return st['connection'] === '' ? 'Use a connection' : `${String(st['connection'])}: ${String(st['action'])}`;
    case 'aiAgent':
      return `Write text with AI: ${valueText(st['instructions'] as WorkflowValue).slice(0, 60)}`;
    default:
      return STEP_LABEL[s.type];
  }
}

/** "PT4H" -> "4 hours", "P2D" -> "2 days". */
export function durationText(iso: string): string {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso);
  if (!m) return iso;
  const parts = [
    [m[1], 'day'],
    [m[2], 'hour'],
    [m[3], 'minute'],
    [m[4], 'second'],
  ]
    .filter(([n]) => n !== undefined && n !== '0')
    .map(([n, unit]) => `${String(n)} ${String(unit)}${n === '1' ? '' : 's'}`);
  return parts.join(' ') || iso;
}

/** A unique step id in the workflow: "createRecord", "createRecord2", … */
export function newStepId(steps: readonly WorkflowStep[], type: WorkflowStep['type']): string {
  const base = { recordCreate: 'create', recordUpdate: 'update', recordTransition: 'move' }[type as string] ?? type;
  const taken = new Set<string>();
  const walk = (list: readonly WorkflowStep[]): void => {
    for (const s of list) {
      taken.add(s.id);
      const st = s as WorkflowStep & Record<string, unknown>;
      if (Array.isArray(st['steps'])) walk(st['steps'] as WorkflowStep[]);
      if (Array.isArray(st['otherwise'])) walk(st['otherwise'] as WorkflowStep[]);
      if (Array.isArray(st['branches'])) for (const b of st['branches'] as { steps: WorkflowStep[] }[]) walk(b.steps);
    }
  };
  walk(steps);
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}${String(n)}`;
  return id;
}

/** A new step of a type the editor builds: about the record that starts the workflow, else filled with what the workspace offers first. */
export function newStep(meta: WorkspaceMeta, steps: readonly WorkflowStep[], type: FormStep, trigger?: WorkflowTrigger): WorkflowStep {
  const id = newStepId(steps, type);
  const own = trigger?.type === 'recordEvent' || trigger?.type === 'manual' ? trigger.object : undefined;
  const object = (type === 'recordCreate' ? undefined : own) ?? meta.objects()[0]?.props.key ?? '';
  switch (type) {
    case 'recordCreate':
      return { id, type, object, values: {} };
    case 'recordUpdate':
      return { id, type, object, record: { $formula: 'record.id' }, values: {} };
    case 'recordTransition':
      return { id, type, object, record: { $formula: 'record.id' }, event: '' };
    case 'approval':
      return { id, type, title: 'Please approve', assignees: { roles: ['owner'] } };
    case 'delay':
      return { id, type, for: 'PT1H' };
    case 'notify':
      return { id, type, to: { roles: ['owner'] }, title: '' };
    case 'sendEmail':
      return { id, type, connection: '', to: '', subject: '', text: '' };
    case 'httpRequest':
      return { id, type, connection: '', method: 'POST', path: '/' };
    case 'connectorAction':
      return { id, type, connection: '', action: '', input: {} };
    case 'aiAgent':
      return { id, type, instructions: 'Summarise this for the team in a few lines', maxWords: 120 };
  }
}

/** A new trigger of a type, filled with what the workspace offers first. */
export function newTrigger(meta: WorkspaceMeta, type: WorkflowTrigger['type']): WorkflowTrigger {
  const object = meta.objects()[0]?.props.key ?? '';
  switch (type) {
    case 'recordEvent':
      return { type, object, event: 'created' };
    case 'manual':
      return { type };
    case 'schedule':
      return { type, cron: '0 8 * * 1-5' };
    case 'webhook':
      return { type, path: 'incoming', fields: {} };
    case 'moduleEvent': {
      const e = meta.events()[0];
      return { type, event: e ? `${e.type}@${String(e.version)}` : '' };
    }
    case 'connector':
      return { type, connection: '', trigger: '', fields: {} };
  }
}

export function newWorkflow(meta: WorkspaceMeta): WorkflowProps {
  return { name: 'New workflow', trigger: newTrigger(meta, 'manual'), steps: [newStep(meta, [], 'recordCreate')], enabled: true };
}

/** The id a new workflow gets in this workspace: "workflow:custom.<key>", unique. */
export function newWorkflowId(meta: WorkspaceMeta, key: string): string {
  const base = key === '' ? 'workflow' : key;
  let id = `workflow:custom.${base}`;
  for (let n = 2; meta.component(id) !== undefined; n++) id = `workflow:custom.${base}${String(n)}`;
  return id;
}

/** A piece of data a step can use: its formula path and how people read it. */
export interface Variable {
  readonly path: string;
  readonly label: string;
  readonly group: string;
  /** The object of the record it names, for ids and links. */
  readonly object?: string;
}

/**
 * The data available to the step at `index` of a workflow's top-level steps: the trigger's data,
 * then each earlier step's output. Used by the "Insert data" picker.
 */
export function variablesAt(meta: WorkspaceMeta, w: WorkflowProps, index: number): Variable[] {
  const out: Variable[] = [{ path: 'today', label: 'Today', group: 'Workflow' }];
  const fieldsOf = (object: string, prefix: string, group: string): void => {
    out.push({ path: `${prefix}.id`, label: 'Id', group, object });
    for (const f of meta.fields(object)) {
      if (f.props.type === 'json' || isFileField(f.props)) continue;
      const to = f.props.type === 'relation' ? f.props.target : undefined;
      out.push({ path: `${prefix}.${f.props.key}`, label: f.props.label, group, ...(to !== undefined ? { object: to } : {}) });
    }
  };
  const t = w.trigger;
  if ((t.type === 'recordEvent' || t.type === 'manual') && t.object !== undefined) {
    const name = objectLabel(meta, t.object);
    fieldsOf(t.object, 'record', `Trigger: the ${name.toLowerCase()}`);
    if (t.type === 'recordEvent' && t.event === 'updated')
      fieldsOf(t.object, 'before', `Trigger: the ${name.toLowerCase()} before the change`);
  }
  if (t.type === 'schedule') out.push({ path: 'scheduledAt', label: 'When the run was due', group: 'Trigger' });
  if (t.type === 'webhook')
    for (const k of Object.keys(t.fields)) out.push({ path: `payload.${k}`, label: k, group: 'Trigger: the request' });
  if (t.type === 'connector')
    for (const k of Object.keys(t.fields)) out.push({ path: `payload.${k}`, label: k, group: 'Trigger: what happened' });
  if (t.type === 'moduleEvent') {
    const e = meta.events().find((x) => `${x.type}@${String(x.version)}` === t.event);
    for (const k of Object.keys(e?.payload ?? {})) out.push({ path: `event.${k}`, label: k, group: 'Trigger: the event' });
  }
  for (const s of w.steps.slice(0, Math.max(0, index))) {
    const st = s as WorkflowStep & Record<string, unknown>;
    const group = `Step: ${stepText(meta, s)}`;
    switch (s.type) {
      case 'recordCreate':
      case 'recordUpdate':
      case 'recordTransition':
        fieldsOf(String(st['object']), s.id, group);
        break;
      case 'approval':
        for (const k of ['decision', 'comment', 'decidedBy']) out.push({ path: `${s.id}.${k}`, label: k, group });
        break;
      case 'form':
        out.push({ path: `${s.id}.submittedBy`, label: 'submittedBy', group });
        for (const f of (st['fields'] as { key: string; label: string }[] | undefined) ?? [])
          out.push({ path: `${s.id}.${f.key}`, label: f.label, group });
        break;
      case 'httpRequest':
      case 'connectorAction':
        for (const k of ['status', 'ok', ...Object.keys((st['outputs'] as Record<string, string> | undefined) ?? {})])
          out.push({ path: `${s.id}.${k}`, label: k, group });
        break;
      case 'aiAgent':
        out.push({ path: `${s.id}.text`, label: 'The text', group });
        break;
      case 'sendEmail':
        out.push({ path: `${s.id}.messageId`, label: 'messageId', group });
        break;
      case 'code':
      case 'extension':
        for (const k of Object.keys((st['outputs'] as Record<string, string> | undefined) ?? {}))
          out.push({ path: `${s.id}.${k}`, label: k, group });
        break;
      default:
        break;
    }
  }
  return out;
}
