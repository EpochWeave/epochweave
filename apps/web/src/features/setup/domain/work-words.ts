import type {
  Blueprint,
  BlueprintDocument,
  BlueprintField,
  BlueprintFilter,
  BlueprintReport,
  BlueprintWorkflow,
  BlueprintWorkflowStep,
} from '@ew/composer/blueprint';
import type { Work } from './draft';
import { TEST_LABEL } from './blueprint-words';

/** One line of what a document, report or workflow does. */
export interface Said {
  readonly label: string;
  readonly text: string;
}

const list = (names: readonly string[], last = 'and'): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} ${last} ${names.at(-1) ?? ''}`;
/** "Customer.Phone" as people say it. */
const spoken = (field: string): string => {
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
  return f.copiedFrom !== undefined ? `Filled in from the ${spoken(f.copiedFrom).toLowerCase()}` : undefined;
}

function documentText(d: BlueprintDocument): Said[] {
  return [
    { label: 'Prints', text: `One ${d.of}${d.stages && d.stages.length > 0 ? `, once it is ${list(d.stages, 'or')}` : ''}` },
    ...(d.to !== undefined ? [{ label: 'Addressed to', text: [spoken(d.to), ...(d.toFields ?? [])].join(', ') }] : []),
    ...(d.fields && d.fields.length > 0 ? [{ label: 'At the top', text: d.fields.map(spoken).join(', ') }] : []),
    ...(d.tables ?? []).map((t) => ({ label: t.of, text: `A table with ${list(t.columns)}` })),
    ...(d.totals && d.totals.length > 0 ? [{ label: 'Totals', text: d.totals.join(', ') }] : []),
    ...(d.notes ?? []).map((text) => ({ label: 'Note', text })),
    ...(d.signatures && d.signatures.length > 0 ? [{ label: 'To sign', text: d.signatures.join(', ') }] : []),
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
    return { label: p.title, text: `${SHOWN[p.show]}: ${what}${by}${filtersText(p.where)}` };
  });
}

const STEP: Readonly<{ [K in BlueprintWorkflowStep['do']]: (s: Extract<BlueprintWorkflowStep, { do: K }>, about: string) => Said }> = {
  notify: (s) => ({
    label: `Tell ${list([...(s.roles ?? []).map((r) => `everyone with the role ${r}`), ...(s.person !== undefined ? [`the ${s.person.toLowerCase()}`] : [])])}`,
    text: [s.title, s.text].filter(Boolean).join('. '),
  }),
  create: (s) => ({ label: `Add one to ${s.object}`, text: valuesText(s.values) }),
  update: (s, about) => ({ label: `Change the ${about}`, text: valuesText(s.values) }),
  move: (s, about) => ({ label: `Move the ${about}`, text: s.move }),
  wait: (s) => ({
    label: 'Wait',
    text:
      s.until !== undefined
        ? `Until ${s.until.toLowerCase()}`
        : (s.hours ?? 0) % 24 === 0
          ? `${String((s.hours ?? 0) / 24)} days`
          : `${String(s.hours)} hours`,
  }),
  approve: (s) => ({ label: `Ask ${list(s.roles, 'or')} to approve`, text: `${s.title}. What follows happens only when they do` }),
};
const valuesText = (values: Readonly<Record<string, string | number | boolean>>): string =>
  Object.entries(values)
    .map(([k, v]) => `${k}: ${typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)}`)
    .join(', ');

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
  const say = STEP[s.do];
  return say(s, about);
}

/** What a document, report or workflow of a draft does, line by line. */
export function workText(bp: Blueprint, w: Work): Said[] {
  if (w.kind === 'document') return (bp.documents ?? []).filter((d) => d.name === w.name).flatMap(documentText);
  if (w.kind === 'report') return (bp.reports ?? []).filter((r) => r.name === w.name).flatMap(reportText);
  return (bp.workflows ?? [])
    .filter((x) => x.name === w.name)
    .flatMap((x) => [
      { label: 'Starts', text: startText(x) },
      ...x.steps.map((s) => stepText(s, (x.when.object ?? 'record').toLowerCase())),
    ]);
}
