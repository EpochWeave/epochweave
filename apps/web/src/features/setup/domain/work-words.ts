import type {
  Blueprint,
  BlueprintDocument,
  BlueprintField,
  BlueprintFilter,
  BlueprintLimit,
  BlueprintReport,
  BlueprintWorkflow,
  BlueprintWorkflowStep,
} from '@ew/composer/blueprint';
import type { Work } from './draft';
import { TEST_LABEL } from './blueprint-words';

/** One thing a document, report or workflow does. A line may hold {Field}, for a value of the record. */
export interface Said {
  readonly label: string;
  readonly lines: readonly string[];
}
const say = (label: string, ...lines: readonly string[]): Said => ({ label, lines });

const list = (names: readonly string[], last = 'and'): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} ${last} ${names.at(-1) ?? ''}`;
/** "Customer.Phone" as people say it. */
export const spoken = (field: string): string => {
  const parts = field.split('.');
  return parts.length === 1 ? field : `${parts.slice(1).join(' ')} of the ${(parts[0] ?? '').toLowerCase()}`;
};
const DAY: Readonly<Record<string, string>> = { '-1': 'yesterday', '0': 'today', '1': 'tomorrow' };
const day = (n: number): string => DAY[String(n)] ?? (n > 0 ? `${String(n)} days from now` : `${String(-n)} days ago`);

function filterText(f: BlueprintFilter): string {
  if (f.daysFromToday !== undefined) return `${spoken(f.field)} ${f.is === 'oneOf' ? 'is' : TEST_LABEL[f.is]} ${day(f.daysFromToday)}`;
  if (Array.isArray(f.value)) return `${spoken(f.field)} is ${list(f.value.map(String), 'or')}`;
  if (typeof f.value === 'boolean') return `${spoken(f.field)} is ${(f.is === 'notEqual') === f.value ? 'no' : 'yes'}`;
  return `${spoken(f.field)} ${f.is === 'oneOf' ? 'is' : TEST_LABEL[f.is]} ${String(f.value ?? '…')}`;
}
const filtersText = (all: readonly BlueprintFilter[] | undefined): string =>
  all && all.length > 0 ? ` where ${list(all.map(filterText))}` : '';

/** How a field gets its value when people do not type it. */
export function filledText(f: BlueprintField): string | undefined {
  if (f.calculated) {
    const sums = (f.calculated.sums ?? []).map(
      (s) => `${s.name} is ${s.field !== undefined ? `the ${s.field.toLowerCase()} of all` : 'the number of'} ${s.of}`,
    );
    return `Worked out: ${f.calculated.formula.replace(/\[([^\]]+)\]/g, '$1')}${sums.length > 0 ? `, where ${list(sums)}` : ''}`;
  }
  if (f.numbered)
    return `Numbered by the system, like ${numberLike(f.numbered.pattern)}${f.numbered.when !== undefined ? `, once ${f.numbered.when.toLowerCase()}` : ''}`;
  return f.copiedFrom !== undefined ? `Filled in from the ${spoken(f.copiedFrom).toLowerCase()}` : undefined;
}

/** The first number a pattern gives: "INV-{YYYY}-{####}" is "INV-2027-0001". */
const numberLike = (pattern: string): string =>
  pattern.replace(/\{([^}]*)\}/g, (_, token: string) => {
    const year = String(new Date().getFullYear());
    if (/^#+$/.test(token)) return '1'.padStart(token.length, '0');
    return token === 'YYYY' ? year : token === 'YY' ? year.slice(2) : token === 'MM' ? '01' : '…';
  });

/** What holds for a field people fill in themselves. */
export function fieldRule(f: BlueprintField): string {
  const said = [
    f.partOf === true ? `Part of the ${(f.linksTo ?? 'record').toLowerCase()}` : f.required === true ? 'Required' : '',
    f.unique === true ? 'No two the same' : '',
    f.startsWith !== undefined
      ? `Starts as ${typeof f.startsWith === 'boolean' ? (f.startsWith ? 'yes' : 'no') : String(f.startsWith)}`
      : '',
    f.remindDaysBefore !== undefined
      ? f.remindDaysBefore === 0
        ? 'Reminds on the day'
        : `Reminds ${String(f.remindDaysBefore)} day${f.remindDaysBefore === 1 ? '' : 's'} before`
      : '',
    f.opensWhenLocked === true ? 'Stays open when locked' : '',
  ];
  return said.filter((x) => x !== '').join('. ');
}

/** How a limit reads: "Never more Tool than Pieces owned, from Start of the hire to Return by of the hire". */
export function limitText(l: BlueprintLimit): string {
  const stages = l.stages && l.stages.length > 0 ? `. Counts while ${list(l.stages, 'or').toLowerCase()}` : '';
  const back = l.untilBack && l.untilBack.length > 0 ? `, and while ${list(l.untilBack, 'or').toLowerCase()} until it is back` : '';
  const most =
    l.outOf === undefined
      ? `Never the same ${l.what.toLowerCase()} twice`
      : `Never more of a ${l.what.toLowerCase()} than its ${l.outOf.toLowerCase()}`;
  return `${most}, at any moment from ${spoken(l.from)} to ${spoken(l.to)}${stages}${back}`;
}

function documentText(d: BlueprintDocument): Said[] {
  return [
    say('Prints', `One ${d.of}${d.stages && d.stages.length > 0 ? `, once it is ${list(d.stages, 'or')}` : ''}`),
    ...(d.to !== undefined ? [say('Addressed to', [spoken(d.to), ...(d.toFields ?? [])].join(', '))] : []),
    ...(d.fields && d.fields.length > 0 ? [say('At the top', d.fields.map(spoken).join(', '))] : []),
    ...(d.tables ?? []).map((t) => say(t.of, `A table with ${list(t.columns)}`)),
    ...(d.totals && d.totals.length > 0 ? [say('Totals', d.totals.join(', '))] : []),
    ...(d.notes ?? []).map((text) => say('Note', text)),
    ...(d.signatures && d.signatures.length > 0 ? [say('To sign', d.signatures.join(', '))] : []),
  ];
}

const SHOWN: Readonly<Record<BlueprintReport['parts'][number]['show'], string>> = {
  number: 'One figure',
  bars: 'Bars',
  line: 'A line over time',
  share: 'Shares of the whole',
  table: 'A table',
  list: 'A list',
};

function reportText(r: BlueprintReport): Said[] {
  return r.parts.map((p) => {
    const measures = (p.measures ?? [{ is: 'count' as const, field: undefined }]).map((m) =>
      m.is === 'count' ? `how many ${p.of}` : `${m.is === 'average' ? 'average ' : ''}${(m.field ?? '').toLowerCase()} of ${p.of}`,
    );
    const what = p.show === 'list' ? `${p.of} with ${list(p.fields ?? [])}` : list(measures);
    const by =
      p.by !== undefined && p.show !== 'number'
        ? ` by ${spoken(p.by).toLowerCase()}${p.every !== undefined ? `, each ${p.every}` : ''}`
        : '';
    return say(p.title, `${SHOWN[p.show]}: ${what}${by}${filtersText(p.where)}`);
  });
}

const STEP: Readonly<{ [K in BlueprintWorkflowStep['do']]: (s: Extract<BlueprintWorkflowStep, { do: K }>, about: string) => Said }> = {
  notify: (s) => {
    const who = [
      ...(s.roles ?? []).map((r) => `everyone with the role ${r}`),
      ...(s.person !== undefined ? [`the ${s.person.toLowerCase()}`] : []),
    ];
    return say(`Tell ${list(who)}`, s.title, ...(s.text !== undefined ? [s.text] : []));
  },
  create: (s) => say(`Add one to ${s.object}`, ...valueLines(s.values)),
  update: (s, about) => say(`Change the ${about}`, ...valueLines(s.values)),
  move: (s, about) => say(`Move the ${about}`, s.move),
  wait: ({ hours = 0, until }) =>
    say(
      'Wait',
      until !== undefined ? `Until ${until.toLowerCase()}` : hours % 24 === 0 ? `${String(hours / 24)} days` : `${String(hours)} hours`,
    ),
  approve: (s) => say(`Ask ${list(s.roles, 'or')} to approve`, s.title, 'What follows happens only when they do'),
};
const valueLines = (values: Readonly<Record<string, string | number | boolean>>): string[] =>
  Object.entries(values).map(([k, v]) => `${k}: ${typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)}`);

const EVERY = { day: 'day', weekday: 'weekday', week: 'Monday', month: 'first of the month' } as const;

function startText({ when, only }: BlueprintWorkflow): string {
  const what = when.object ?? 'record';
  const which = filtersText(only);
  switch (when.event) {
    case 'created':
      return `When one is added to ${what}${which}`;
    case 'changed':
      return `When ${when.fields && when.fields.length > 0 ? `${list(when.fields, 'or')} of ` : ''}a record of ${what} changes${which}`;
    case 'moved':
      return `When a record of ${what} becomes ${when.to ?? 'another stage'}${which}`;
    case 'button':
      return `When someone presses its button on a record of ${what}${which}`;
    case 'schedule':
      return `Every ${EVERY[when.every ?? 'day']} at ${when.at ?? '08:00'}${when.object !== undefined ? `, for each of ${what}${which}` : ''}`;
  }
}

function stepText<K extends BlueprintWorkflowStep['do']>(s: Extract<BlueprintWorkflowStep, { do: K }>, about: string): Said {
  return STEP[s.do](s, about);
}

/** What a document, report or workflow of a draft does, line by line. */
export function workText(bp: Blueprint, w: Work): Said[] {
  if (w.kind === 'document') return (bp.documents ?? []).filter((d) => d.name === w.name).flatMap(documentText);
  if (w.kind === 'report') return (bp.reports ?? []).filter((r) => r.name === w.name).flatMap(reportText);
  return (bp.workflows ?? [])
    .filter((x) => x.name === w.name)
    .flatMap((x) => [say('Starts', startText(x)), ...x.steps.map((s) => stepText(s, (x.when.object ?? 'record').toLowerCase()))]);
}
