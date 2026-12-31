import type { AiQuestion, FieldProps, WorkflowProps, WorkflowStep } from '@ew/shared/contracts';
import { isFileField } from '../../../shared/format/files';
import type { WorkspaceMeta } from '../../../shared/metadata/metadata';
import { wayTo, type AnyStep } from './step-tree';
import { stepName } from './workflows';

/** A piece of data a step can use: its formula and how people read it. */
export interface Variable {
  readonly path: string;
  readonly label: string;
  readonly group: string;
  /** What it holds, for comparing it and for fields of the same kind. */
  readonly field: FieldProps;
  /** The object of the record it names, for ids and links. */
  readonly object?: string;
  /** What to write for that record in a text: its name, as a formula. None where it cannot be read. */
  readonly named?: string;
  /** A list, for "Repeat for each": what each of its items holds. */
  readonly items?: readonly Item[];
}

interface Item {
  /** Only its id is known: formulas cannot go on from it to the record. */
  readonly idOnly?: true;
  readonly key: string;
  readonly field: FieldProps;
  readonly object?: string;
}

const made = (type: FieldProps['type'], label: string, more: Partial<FieldProps> = {}): FieldProps => ({
  object: 'custom.value',
  key: 'value',
  type,
  label,
  ...more,
});

const KINDS = { text: 'text', number: 'decimal', money: 'money', bool: 'boolean', date: 'date' } as const;
type Outputs = Record<string, keyof typeof KINDS>;

const DECISIONS = [
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'expired', label: 'Nobody answered in time' },
];

/** "customerName" as people read it: "Customer name". */
const spoken = (key: string): string => {
  const words = key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`)
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** What a record of an object holds that formulas can read: its id, and each field that is not a file. */
function itemsOf(meta: WorkspaceMeta, object: string): Item[] {
  const name = meta.object(object)?.props.labelSingular ?? 'record';
  return [
    { key: 'id', field: made('relation', `This ${name.toLowerCase()}`, { target: object }), object },
    ...meta
      .fields(object)
      .filter((f) => f.props.type !== 'json' && !isFileField(f.props))
      .map((f) => ({
        key: f.props.key,
        field: f.props,
        ...(f.props.type === 'relation' && f.props.target !== undefined ? { object: f.props.target } : {}),
      })),
  ];
}

/** The name of the record an id or a link stands for. Formulas follow links from a record by its name, not from the result of a function. */
function nameOf(meta: WorkspaceMeta, i: Item, prefix: string): { named?: string } {
  const title = meta.titleField(i.object ?? '')?.props.key;
  if (title === undefined || i.idOnly === true || (i.key !== 'id' && prefix.includes('('))) return {};
  return { named: i.key === 'id' ? `${prefix}.${title}` : `${prefix}.${i.key}.${title}` };
}

function recordData(meta: WorkspaceMeta, items: readonly Item[], prefix: string, group: string, links = true): Variable[] {
  const own = items.map((i) => ({
    path: `${prefix}.${i.key}`,
    label: i.field.label,
    group,
    field: i.field,
    ...(i.object !== undefined ? { object: i.object, ...nameOf(meta, i, prefix) } : {}),
  }));
  if (!links) return own;
  const linked = items.flatMap((i) =>
    i.key === 'id' || i.object === undefined || i.idOnly === true
      ? []
      : recordData(
          meta,
          itemsOf(meta, i.object).filter((x) => x.key !== 'id'),
          `${prefix}.${i.key}`,
          `${group}, its ${i.field.label.toLowerCase()}`,
          false,
        ),
  );
  return [...own, ...linked];
}

const outputData = (outputs: Outputs, prefix: string, group: string): Variable[] =>
  Object.entries(outputs).map(([k, t]) => ({
    path: `${prefix}.${k}`,
    label: spoken(k),
    group,
    field: made(KINDS[t], spoken(k)),
  }));

function listData(meta: WorkspaceMeta, path: string, group: string, items: readonly Item[], object?: string): Variable[] {
  return [
    { path, label: 'All of them', group, field: made('json', 'All of them'), items },
    { path: `COUNT(${path})`, label: 'How many', group, field: made('integer', 'How many') },
    ...(object !== undefined ? recordData(meta, items, `FIRST(${path})`, `${group}, the first one`, false) : []),
  ];
}

/** What a step gives the steps after it. */
function given(meta: WorkspaceMeta, s: WorkflowStep, known: readonly Variable[]): Variable[] {
  const st = s as AnyStep;
  const group = `Step: ${stepName(meta, s)}`;
  const object = typeof st['object'] === 'string' ? st['object'] : '';
  const outputs = (st['outputs'] as Outputs | undefined) ?? {};
  switch (s.type) {
    case 'recordCreate':
    case 'recordUpdate':
    case 'recordTransition':
    case 'recordUpsert':
    case 'recordDelete':
      return recordData(meta, itemsOf(meta, object), s.id, group);
    case 'recordFind':
      return listData(meta, s.id, group, itemsOf(meta, object), object);
    case 'recordGroups': {
      const by = ((st['groupBy'] as { field: string; as: string }[] | undefined) ?? []).flatMap((g): Item[] => {
        const [first = '', second] = g.field.split('.');
        const own = meta.field(object, first);
        const f = second === undefined ? own : meta.field(own?.props.target ?? '', second);
        const to = f?.props.type === 'relation' ? f.props.target : undefined;
        return f ? [{ key: g.as, field: f.props, ...(to !== undefined ? { object: to, idOnly: true as const } : {}) }] : [];
      });
      const sums = ((st['sums'] as string[] | undefined) ?? []).flatMap((k): Item[] => {
        const f = meta.field(object, k);
        return f ? [{ key: k, field: f.props }] : [];
      });
      const items = [...by, ...sums, { key: 'count', field: made('integer', 'How many') }];
      // Without groups there is one total, and it can be used as it is.
      return by.length === 0 ? recordData(meta, items, `FIRST(${s.id})`, group, false) : listData(meta, s.id, group, items);
    }
    case 'share': {
      const list = (st['among'] as { list?: { $formula: string } } | undefined)?.list;
      if (!list) return [{ path: `${s.id}.person`, label: 'Who it is', group, field: made('person', 'Who it is') }];
      const from = known.find((v) => v.path === list.$formula)?.items;
      return from ? recordData(meta, from, s.id, group) : [];
    }
    case 'approval':
      return [
        { path: `${s.id}.decision`, label: 'Decision', group, field: made('select', 'Decision', { options: DECISIONS }) },
        { path: `${s.id}.comment`, label: 'Comment', group, field: made('text', 'Comment') },
        { path: `${s.id}.decidedBy`, label: 'Who decided', group, field: made('person', 'Who decided') },
      ];
    case 'form':
      return [
        { path: `${s.id}.submittedBy`, label: 'Who filled it in', group, field: made('person', 'Who filled it in') },
        ...((st['fields'] as { key: string; label: string; type: keyof typeof KINDS }[] | undefined) ?? []).map((f) => ({
          path: `${s.id}.${f.key}`,
          label: f.label,
          group,
          field: made(KINDS[f.type], f.label),
        })),
      ];
    case 'httpRequest':
    case 'connectorAction':
      return outputData({ status: 'number', ok: 'bool', ...outputs }, s.id, group);
    case 'aiAgent':
      if (st['questions'] !== undefined)
        return (st['questions'] as readonly AiQuestion[]).map((q) => ({
          path: `${s.id}.${q.key}`,
          label: q.label,
          group,
          field: made(q.type === 'choice' ? 'select' : KINDS[q.type], q.label, q.choices ? { options: q.choices } : {}),
        }));
      return [{ path: `${s.id}.text`, label: 'The text', group, field: made('longText', 'The text') }];
    case 'sendEmail':
      return [{ path: `${s.id}.messageId`, label: 'Message id', group, field: made('text', 'Message id') }];
    case 'code':
    case 'extension':
      return outputData(outputs, s.id, group);
    default:
      return [];
  }
}

/** What the start of the workflow gives every step. */
function triggerDataOf(meta: WorkspaceMeta, w: WorkflowProps): Variable[] {
  const t = w.trigger;
  const out: Variable[] = [
    { path: 'today', label: 'Today', group: 'Workflow', field: made('date', 'Today') },
    { path: 'startedBy', label: 'Whoever started it', group: 'Workflow', field: made('person', 'Whoever started it') },
  ];
  switch (t.type) {
    case 'recordEvent':
    case 'manual': {
      if (t.object === undefined) return out;
      const name = `Trigger: the ${(meta.object(t.object)?.props.labelSingular ?? t.object).toLowerCase()}`;
      const items = itemsOf(meta, t.object);
      if (t.type === 'manual' && t.many === true) {
        const many = `Trigger: the chosen ${(meta.object(t.object)?.props.labelPlural ?? t.object).toLowerCase()}`;
        return [...out, ...listData(meta, 'records', many, items, t.object)];
      }
      out.push(...recordData(meta, items, 'record', name));
      if (t.type === 'recordEvent' && t.event === 'updated')
        out.push(...recordData(meta, items, 'before', `${name} before the change`, false));
      return out;
    }
    case 'schedule':
      return [
        ...out,
        { path: 'scheduledAt', label: 'When the run was due', group: 'Trigger', field: made('text', 'When the run was due') },
      ];
    case 'webhook':
      return [...out, ...outputData(t.fields, 'payload', 'Trigger: the request')];
    case 'connector':
      return [...out, ...outputData(t.fields, 'payload', 'Trigger: what happened')];
    case 'moduleEvent': {
      const e = meta.events().find((x) => `${x.type}@${String(x.version)}` === t.event);
      const payload: Outputs = Object.fromEntries(
        Object.entries(e?.payload ?? {}).map(([k, type]) => [k, type === 'datetime' ? 'text' : type]),
      );
      return [...out, ...outputData(payload, 'event', 'Trigger: the event')];
    }
  }
}

/**
 * The data a step can use: what started the workflow, what the steps before it gave, and inside a
 * repeat the item it is at. For the trigger itself, only what started it.
 */
export function variablesAt(meta: WorkspaceMeta, w: WorkflowProps, step?: string): Variable[] {
  const seen = triggerDataOf(meta, w);
  const way = step === undefined ? [] : (wayTo(w.steps, step) ?? []);
  /** With what each step before gives, which may be about what the steps before that one gave. */
  const after = (data: Variable[], steps: readonly WorkflowStep[]): Variable[] =>
    steps.reduce<Variable[]>((known, s) => [...known, ...given(meta, s, known)], data);
  const all = way.reduce<Variable[]>((data, { holder, before }) => {
    if (holder?.type !== 'iterator') return after(data, before);
    const over = overOf(holder);
    const list = data.find((v) => v.path === over && v.items !== undefined);
    // Inside a repeat in a repeat, "item" is the inner one; and the first of the list is not the item at hand.
    const others = data.filter((v) => !v.path.startsWith('item.') && !v.path.startsWith(`FIRST(${over})`));
    return after([...others, ...(list?.items ? recordData(meta, list.items, 'item', 'Each item') : [])], before);
  }, seen);
  // What is nearest first: the item at hand, then what started it, then the steps.
  const rank = (v: Variable): number =>
    v.path.startsWith('item.') ? 0 : v.group.startsWith('Trigger') ? 1 : v.group === 'Workflow' ? 3 : 2;
  return all.toSorted((a, b) => rank(a) - rank(b));
}

/** The list a repeat goes through, as its formula. */
export function overOf(s: WorkflowStep): string {
  const over = (s as AnyStep)['over'] as { $formula?: unknown } | undefined;
  return typeof over?.$formula === 'string' ? over.$formula.trim() : '';
}
