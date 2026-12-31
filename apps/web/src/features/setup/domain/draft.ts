import type { Blueprint, BlueprintStep } from '@ew/composer/blueprint';

/** What a draft adds besides records and their rules. */
export type WorkKind = 'document' | 'report' | 'workflow';

export interface Work {
  readonly kind: WorkKind;
  readonly name: string;
}

export const WORK_GROUPS: readonly { readonly kind: WorkKind; readonly title: string }[] = [
  { kind: 'document', title: 'Documents' },
  { kind: 'report', title: 'Reports' },
  { kind: 'workflow', title: 'Workflows' },
];

export const workKey = (w: Work): string => `${w.kind}/${w.name}`;

type AllWork = Pick<Blueprint, 'documents' | 'reports' | 'workflows'>;

export function workOf(bp: AllWork): Work[] {
  return [
    ...(bp.documents ?? []).map((d): Work => ({ kind: 'document', name: d.name })),
    ...(bp.reports ?? []).map((r): Work => ({ kind: 'report', name: r.name })),
    ...(bp.workflows ?? []).map((w): Work => ({ kind: 'workflow', name: w.name })),
  ];
}

/** What people unticked: record names, "Record/Rule" names, module keys, and work by its key. */
export interface Unticked {
  readonly objects: string[];
  readonly rules: string[];
  readonly modules: string[];
  readonly work: string[];
}

/** The records of a draft that something is about, by either of their names. */
function aboutNone(bp: Blueprint, off: Unticked): (name: string | undefined) => boolean {
  const gone = new Set(bp.objects.filter((o) => off.objects.includes(o.name)).flatMap((o) => [o.name, o.plural]));
  return (name) => name === undefined || !gone.has(name);
}

/** Work that goes on without the records that were left out. */
export function workKept(bp: Blueprint, off: Unticked): AllWork {
  const here = aboutNone(bp, off);
  const on = (kind: WorkKind, name: string): boolean => !off.work.includes(workKey({ kind, name }));
  const documents = (bp.documents ?? [])
    .filter((d) => on('document', d.name) && here(d.of))
    .map((d) => ({ ...d, ...(d.tables ? { tables: d.tables.filter((t) => here(t.of)) } : {}) }));
  const reports = (bp.reports ?? [])
    .filter((r) => on('report', r.name))
    .map((r) => ({ ...r, parts: r.parts.filter((p) => here(p.of)) }))
    .filter((r) => r.parts.length > 0);
  const workflows = (bp.workflows ?? [])
    .filter((w) => on('workflow', w.name) && here(w.when.object))
    .map((w) => ({ ...w, steps: w.steps.filter((s) => s.do !== 'create' || here(s.object)) }))
    .filter((w) => w.steps.length > 0);
  return {
    ...(documents.length > 0 ? { documents } : {}),
    ...(reports.length > 0 ? { reports } : {}),
    ...(workflows.length > 0 ? { workflows } : {}),
  };
}

/** The blueprint as it will be built: without what people unticked. */
export function chosenBlueprint(bp: Blueprint, off: Unticked): Blueprint {
  const objects = bp.objects
    .filter((o) => !off.objects.includes(o.name))
    .map((o) => {
      const rules = (o.rules ?? []).filter((r) => !off.rules.includes(`${o.name}/${r.name}`));
      const { rules: _rules, ...rest } = o;
      return rules.length > 0 ? { ...rest, rules } : rest;
    });
  // Scenarios about a record that was left out would fail; they go with it.
  const names = new Set(objects.map((o) => o.name));
  const scenarios = bp.scenarios
    .filter((sc) => sc.steps.every((st) => !('object' in st) || names.has(st.object)))
    .map((sc) => ({ ...sc, steps: withoutRefusalsOf(sc.steps, off.rules) }))
    .filter((sc) => sc.steps.length > 0);
  return { summary: bp.summary, objects, ...workKept(bp, off), scenarios };
}

/** The steps of an example without those that a rule people unticked would refuse. */
function withoutRefusalsOf(steps: readonly BlueprintStep[], rules: readonly string[]): BlueprintStep[] {
  const gone = new Set(rules.map((r) => r.slice(r.indexOf('/') + 1)));
  return steps.filter((s) => !('because' in s) || s.because === undefined || !gone.has(s.because));
}

/** Everything in a draft by name, with what it holds, to tell one draft from the next. */
const contents = (bp: Blueprint | undefined): Map<string, string> =>
  new Map(
    bp
      ? [...bp.objects, ...(bp.documents ?? []), ...(bp.reports ?? []), ...(bp.workflows ?? [])].map((x) => [x.name, JSON.stringify(x)])
      : [],
  );

/** How a new blueprint differs from the last one, in a sentence. */
export function changesSaid(before: Blueprint | undefined, after: Blueprint): string {
  const was = contents(before);
  const is = contents(after);
  const added = [...is.keys()].filter((n) => !was.has(n));
  const changed = [...is].filter(([n, text]) => was.has(n) && was.get(n) !== text).map(([n]) => n);
  const removed = [...was.keys()].filter((n) => !is.has(n));
  const parts = [
    added.length > 0 ? `added ${added.join(', ')}` : undefined,
    changed.length > 0 ? `changed ${changed.join(', ')}` : undefined,
    removed.length > 0 ? `took out ${removed.join(', ')}` : undefined,
  ].filter((x): x is string => x !== undefined);
  return parts.length > 0 ? `Done: I ${parts.join('; ')}.` : 'Done. The records stay as they were; the details changed.';
}

/** How much a draft holds: "4 records, a report and 2 workflows". */
export function draftSaid(bp: Blueprint): string {
  const count = (n: number, one: string): string[] => (n === 0 ? [] : [n === 1 ? `one ${one}` : `${String(n)} ${one}s`]);
  const parts = [
    ...count(bp.objects.length, 'record'),
    ...count((bp.documents ?? []).length, 'document'),
    ...count((bp.reports ?? []).length, 'report'),
    ...count((bp.workflows ?? []).length, 'workflow'),
  ];
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1) ?? ''}` : (parts[0] ?? '');
}
