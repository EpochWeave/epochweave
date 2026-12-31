import { withArticle } from '@ew/shared/contracts';
import type { WorkflowProps, WorkflowStep, WorkflowTrigger, WorkflowValue } from '@ew/shared/contracts';
import type { FieldInfo, WorkspaceMeta } from '../../../shared/metadata/metadata';
import { scheduleText } from './schedule';
import { allSteps, blocksOf, pathsOf } from './step-tree';

/** Steps the editor builds with a form; any other step is edited as JSON. */
export const FORM_STEPS = [
  'recordCreate',
  'recordUpdate',
  'recordTransition',
  'recordUpsert',
  'recordDelete',
  'recordFind',
  'recordGroups',
  'share',
  'code',
  'branch',
  'onlyIf',
  'iterator',
  'fail',
  'approval',
  'form',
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
  recordUpsert: 'Create or update a record',
  recordDelete: 'Delete a record',
  recordFind: 'Find records',
  recordGroups: 'Add up records',
  share: 'Share out',
  command: 'Run a command',
  branch: 'Choose a path',
  onlyIf: 'Continue only if',
  iterator: 'Repeat for each item',
  delay: 'Wait',
  fail: 'Stop with a message',
  approval: 'Ask for approval',
  form: 'Ask for information',
  notify: 'Notify people',
  sendEmail: 'Send an email',
  httpRequest: 'Call a web API',
  code: 'Run code',
  extension: 'Run a module step',
  publishEvent: 'Publish a module event',
  aiAgent: 'Use AI',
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

const RECORD_EVENT_LABEL: Readonly<Record<Extract<WorkflowTrigger, { type: 'recordEvent' }>['event'], string>> = {
  created: 'is created',
  updated: 'is updated',
  saved: 'is created or updated',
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

/**
 * The value an input box holds: a formula when asked, else the text. Without a field to say what it
 * is, a number and true or false are taken as such; "0712 000 000" and "007" are not numbers.
 */
export function valueFrom(text: string, formula: boolean, guess = true): WorkflowValue | undefined {
  if (text.trim() === '') return formula && text !== '' ? { $formula: text } : undefined;
  if (formula) return { $formula: text };
  if (!guess) return text;
  if (String(Number(text.trim())) === text.trim() && /^-?\d/.test(text.trim())) return Number(text.trim());
  if (text === 'true' || text === 'false') return text === 'true';
  return text;
}

/** A value in the few words of a card: what was typed, with "…" where data goes. What a function is given is not said. */
function gist(v: WorkflowValue | undefined): string {
  if (!isFormula(v)) return valueText(v);
  let depth = 0;
  let out = '';
  for (const [part] of v.$formula.matchAll(/"(?:[^"\\]|\\.)*"|[()]|[^"()]+/g)) {
    if (depth === 0 && part.startsWith('"')) out += part.slice(1, -1).replace(/\\(.)/g, '$1');
    else if (depth === 0 && /[^\s&]/.test(part) && !out.endsWith('…')) out += '…';
    if (part === '(') depth += 1;
    if (part === ')') depth -= 1;
  }
  return out;
}

function objectLabel(meta: WorkspaceMeta, key: string | undefined, plural = false): string {
  const o = key !== undefined ? meta.object(key) : undefined;
  if (!o) return key ?? (plural ? 'records' : 'record');
  return plural ? o.props.labelPlural : o.props.labelSingular;
}

/** The trigger in words: "When a Lease is created". */
export function triggerText(meta: WorkspaceMeta, t: WorkflowTrigger): string {
  switch (t.type) {
    case 'recordEvent':
      return `When ${withArticle(objectLabel(meta, t.object).toLowerCase())} ${RECORD_EVENT_LABEL[t.event]}${t.condition !== undefined ? ' (with a condition)' : ''}`;
    case 'manual':
      if (t.object === undefined) return 'Run by hand';
      return t.many === true
        ? `Run by hand on many ${objectLabel(meta, t.object, true).toLowerCase()}`
        : `Run by hand on ${withArticle(objectLabel(meta, t.object).toLowerCase())}`;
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

/** What a step is called: its own name, else what it does. */
export const stepName = (meta: WorkspaceMeta, s: WorkflowStep): string =>
  s.name !== undefined && s.name.trim() !== '' ? s.name : stepText(meta, s);

/** One line about what a step does. */
export function stepText(meta: WorkspaceMeta, s: WorkflowStep): string {
  const st = s as WorkflowStep & Record<string, unknown>;
  const object = typeof st['object'] === 'string' ? st['object'] : undefined;
  switch (s.type) {
    case 'recordCreate':
      return `Create ${withArticle(objectLabel(meta, object).toLowerCase())}`;
    case 'recordUpdate':
      return `Update ${withArticle(objectLabel(meta, object).toLowerCase())}`;
    case 'recordTransition':
      return `Move ${withArticle(objectLabel(meta, object).toLowerCase())}: ${String(st['event'])}`;
    case 'recordUpsert':
      return `Create or update ${withArticle(objectLabel(meta, object).toLowerCase())} by ${(meta.field(object ?? '', String(st['match']))?.props.label ?? '…').toLowerCase()}`;
    case 'recordDelete':
      return `Delete ${withArticle(objectLabel(meta, object).toLowerCase())}`;
    case 'form':
      return `Ask for information: ${String(st['title'])}`;
    case 'recordFind': {
      const many = objectLabel(meta, object, true).toLowerCase();
      const by = ((st['filter'] as { field: string }[] | undefined) ?? []).map(
        (f) => meta.field(object ?? '', f.field)?.props.label ?? f.field,
      );
      return by.length === 0 ? `Find all ${many}` : `Find ${many} by ${by.join(', ').toLowerCase()}`;
    }
    case 'branch':
      return `Paths: ${[...pathsOf(s).map((p, n) => p.label ?? `Path ${String(n + 1)}`), ...(st['otherwise'] !== undefined ? ['otherwise'] : [])].join(', ')}`;
    case 'iterator': {
      const n = blocksOf(s)[0]?.steps.length ?? 0;
      return `${String(n)} ${n === 1 ? 'step' : 'steps'} for each item`;
    }
    case 'recordGroups': {
      const by = ((st['groupBy'] as { field: string }[] | undefined) ?? []).map((g) => {
        const [first = '', second] = g.field.split('.');
        const own = meta.field(object ?? '', first);
        return (second === undefined ? own : meta.field(own?.props.target ?? '', second))?.props.label.toLowerCase() ?? g.field;
      });
      return `Add up ${objectLabel(meta, object, true).toLowerCase()}${by.length > 0 ? ` for each ${by.join(' and ')}` : ''}`;
    }
    case 'share':
      return `Share out ${{ turn: 'one after the other', fewest: 'to whoever has the fewest', random: 'by chance' }[String(st['how'])] ?? ''}`;
    case 'fail':
      return `Stop: ${gist(st['message'] as WorkflowValue)}`;
    case 'approval':
      return `Ask for approval: ${String(st['title'])}`;
    case 'delay':
      return typeof st['for'] === 'string' ? `Wait ${durationText(st['for'])}` : 'Wait until a date';
    case 'notify':
      return `Notify people: ${gist(st['title'] as WorkflowValue)}`;
    case 'sendEmail':
      return `Send an email: ${gist(st['subject'] as WorkflowValue)}`;
    case 'httpRequest':
      return `Call ${String(st['connection'])}: ${String(st['method'])} ${valueText(st['path'] as WorkflowValue)}`;
    case 'connectorAction':
      return st['connection'] === '' ? 'Use a connection' : `${String(st['connection'])}: ${String(st['action'])}`;
    case 'aiAgent':
      return st['questions'] !== undefined
        ? `Find out with AI: ${(st['questions'] as readonly { label: string }[]).map((q) => q.label).join(', ')}`
        : `Write with AI: ${gist(st['instructions'] as WorkflowValue).slice(0, 60)}`;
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
  const base =
    {
      recordCreate: 'create',
      recordUpdate: 'update',
      recordTransition: 'move',
      recordUpsert: 'save',
      recordDelete: 'delete',
      recordFind: 'find',
      recordGroups: 'totals',
      onlyIf: 'check',
      form: 'ask',
      iterator: 'each',
      branch: 'choose',
    }[type as string] ?? type;
  const taken = new Set(allSteps(steps).map((s) => s.id));
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}${String(n)}`;
  return id;
}

/** The question a new form starts with. */
const ASKED_FIRST = { key: 'question1', label: 'Question 1', type: 'text', required: true };

const NAMES_IT: ReadonlySet<string> = new Set(['text', 'email', 'phone', 'url', 'integer', 'relation', 'person', 'date']);
/** The fields a record can be found by, those that no two records share first. */
export const matchable = (meta: WorkspaceMeta, object: string): FieldInfo[] =>
  meta
    .fields(object)
    .filter((f) => NAMES_IT.has(f.props.type))
    .sort((x, y) => Number(y.props.unique === true) - Number(x.props.unique === true));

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
    case 'recordUpsert': {
      const by = matchable(meta, object)[0]?.props.key ?? '';
      return { id, type, object, match: by, values: {} };
    }
    case 'recordDelete':
      return { id, type, object, record: { $formula: '' } };
    case 'onlyIf':
      return { id, type, when: '' };
    case 'form':
      return { id, type, title: 'Please fill this in', assignees: { users: [{ $formula: 'startedBy' }] }, fields: [ASKED_FIRST] };
    case 'recordGroups':
      return { id, type, object, groupBy: [], sums: [], filter: [] };
    case 'share':
      return { id, type, among: { role: 'owner' }, how: 'turn' };
    case 'code':
      return { id, type, language: 'javascript', source: 'return {};' };
    case 'recordFind':
      return { id, type, object, filter: [] };
    case 'branch':
      return { id, type, branches: [{ when: '', label: 'Path 1', steps: [] }] };
    case 'iterator':
      return { id, type, over: { $formula: '' }, steps: [] };
    case 'fail':
      return { id, type, message: '' };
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
