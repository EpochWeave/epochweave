import type { GroupsDataset, RecordsDataset, ReportBlock, ReportElement, ReportProps, StatementDataset } from '@ew/shared/contracts';
import { DomainError, isDomainError } from '@ew/shared/utils';
import { noSuchField } from '@ew/platform/data';
import type { FieldPath, GroupBucket, GroupKey, GroupMeasure, GroupQuery, GroupRow, ListQuery, ObjectModel } from '@ew/platform/data';

/** Exact decimal text arithmetic for report cells ("-1250.5"); never through floating point. */
export const dec = {
  parse(v: string): { n: bigint; scale: number } {
    const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(v.trim());
    if (!m) throw new DomainError('INTERNAL', `Not a decimal: ${v}`);
    const frac = m[3] ?? '';
    const n = BigInt(`${m[2] ?? '0'}${frac}`);
    return { n: m[1] === '-' ? -n : n, scale: frac.length };
  },
  format(n: bigint, scale: number): string {
    const neg = n < 0n;
    const digits = (neg ? -n : n).toString().padStart(scale + 1, '0');
    const whole = digits.slice(0, digits.length - scale);
    const frac = scale > 0 ? digits.slice(digits.length - scale).replace(/0+$/, '') : '';
    const text = frac.length > 0 ? `${whole}.${frac}` : whole;
    return neg && /[1-9]/.test(text) ? `-${text}` : text;
  },
  add(a: string | null, b: string | null): string | null {
    if (a === null) return b;
    if (b === null) return a;
    const x = dec.parse(a);
    const y = dec.parse(b);
    const scale = Math.max(x.scale, y.scale);
    const n = x.n * 10n ** BigInt(scale - x.scale) + y.n * 10n ** BigInt(scale - y.scale);
    return dec.format(n, scale);
  },
  neg(a: string | null): string | null {
    if (a === null) return null;
    const x = dec.parse(a);
    return dec.format(-x.n, x.scale);
  },
  sign(a: string | null): -1 | 0 | 1 {
    if (a === null) return 0;
    const x = dec.parse(a);
    return x.n > 0n ? 1 : x.n < 0n ? -1 : 0;
  },
  /** A decimal or an exact fraction ("100/3") as decimal text, rounded half away from zero. */
  fromExact(v: string, scale = 6): string {
    const [top = '0', bottom] = v.split('/');
    if (bottom === undefined) {
      const x = dec.parse(top);
      if (x.scale <= scale) return dec.format(x.n, x.scale);
      const cut = 10n ** BigInt(x.scale - scale);
      const q = x.n / cut;
      const r = x.n % cut;
      const up = (r < 0n ? -r : r) * 2n >= cut ? (x.n < 0n ? -1n : 1n) : 0n;
      return dec.format(q + up, scale);
    }
    const a = dec.parse(top);
    const b = dec.parse(bottom);
    // a.n / 10^a.scale  ÷  b.n / 10^b.scale, to `scale` places.
    const num = a.n * 10n ** BigInt(b.scale + scale);
    const den = b.n * 10n ** BigInt(a.scale);
    if (den === 0n) throw new DomainError('INTERNAL', 'division by zero');
    const q = num / den;
    const r = num % den;
    const neg = num < 0n !== den < 0n;
    const up = (r < 0n ? -r : r) * 2n >= (den < 0n ? -den : den) ? (neg ? -1n : 1n) : 0n;
    return dec.format(q + up, scale);
  },
};

export interface ReportPeriod {
  readonly from?: string;
  readonly to: string;
}

export type CompareWith = 'none' | 'previous' | 'lastYear';

export interface ReportLine {
  /** The grouping value (an account id), or null for a section without lines. */
  readonly key: string | null;
  readonly label: string;
  readonly cells: Readonly<Record<string, string | null>>;
  /** The record a line stands for, to open it. */
  readonly record?: { readonly object: string; readonly id: string };
}

export interface ReportRow {
  readonly id: string;
  readonly kind: ReportElement['kind'];
  readonly label: string;
  readonly cells: Readonly<Record<string, string | null>>;
  readonly lines: readonly ReportLine[];
}

export interface StatementResult {
  readonly kind: 'statement';
  readonly currency: string | null;
  readonly columns: readonly { readonly id: string; readonly label: string }[];
  readonly rows: readonly ReportRow[];
}

export interface GroupsRow {
  /** Each dimension's value as text (an id, a choice, a bucket's first day), or null for none. */
  readonly keys: readonly (string | null)[];
  readonly labels: readonly string[];
  readonly values: Readonly<Record<string, string | null>>;
  readonly previous?: Readonly<Record<string, string | null>>;
  /** The record the first dimension's value stands for, to open it. */
  readonly record?: { readonly object: string; readonly id: string };
}

export interface GroupsResult {
  readonly kind: 'groups';
  readonly dimensions: readonly {
    readonly id: string;
    readonly label: string;
    readonly bucket?: GroupBucket;
    /** A choice field's own colours, by value, so a chart shows "Paid" the same everywhere. */
    readonly colors?: Readonly<Record<string, string>>;
  }[];
  readonly measures: readonly {
    readonly id: string;
    readonly label: string;
    readonly format: 'number' | 'money' | 'percent';
    readonly currency: string | null;
  }[];
  readonly rows: readonly GroupsRow[];
  readonly total: { readonly values: Readonly<Record<string, string | null>>; readonly previous?: Readonly<Record<string, string | null>> };
}

export interface RecordsResult {
  readonly kind: 'records';
  readonly object: string;
  readonly columns: readonly { readonly key: string; readonly label: string; readonly type: string }[];
  /** Each record's values, and the names of the relations and choices among them. */
  readonly records: readonly {
    readonly id: string;
    readonly values: Readonly<Record<string, unknown>>;
    readonly labels: Readonly<Record<string, string>>;
  }[];
}

export type DatasetResult = GroupsResult | StatementResult | RecordsResult;

export interface ReportResult {
  readonly report: string;
  readonly name: string;
  readonly description?: string;
  readonly period: ReportProps['period'];
  readonly current: ReportPeriod;
  readonly compare: CompareWith;
  readonly previous?: ReportPeriod;
  readonly blocks: readonly ReportBlock[];
  readonly datasets: Readonly<Record<string, DatasetResult>>;
  /** Blocks were left out because they use fields that the reader's role does not see. */
  readonly withheld?: true;
}

/** What the runner needs from the data layer, already limited to what the caller may read. */
export interface ReportData {
  model(object: string): ObjectModel | undefined;
  groups(m: ObjectModel, q: GroupQuery): Promise<GroupRow[]>;
  /** Names of records of an object, by id; ones the caller may not read are left out. */
  labels(m: ObjectModel, ids: readonly string[], fields: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /** The workspace's people, for figures by person. */
  people?(): Promise<readonly { readonly id: string; readonly name: string }[]>;
  /** Read restrictions on related objects, by relation field of the reported object. */
  relatedRestrict(m: ObjectModel, relations: readonly string[]): Promise<Record<string, NonNullable<ListQuery['restrict']>>>;
  restrict(m: ObjectModel): Promise<ListQuery['restrict'] | undefined>;
  /** Records the caller may read. */
  list?(m: ObjectModel, q: ListQuery): Promise<{ records: readonly { id: string; values: Readonly<Record<string, unknown>> }[] }>;
  /** Evaluate formulas (the engine) with typed inputs; each result, or a thrown error. */
  evaluate?(
    formulas: readonly { id: string; formula: string }[],
    types: Readonly<Record<string, string>>,
    values: Readonly<Record<string, unknown>>,
  ): Record<string, unknown>;
  /** The workspace's time zone, for date-time buckets. */
  readonly timeZone?: string;
  /** The workspace's base currency: money is reported in it (ADR 0026). */
  readonly baseCurrency?: string;
}

/** A grouping value as text: ids and choices as they are, other values as JSON; none as null. */
const keyText = (v: unknown): string | null =>
  v === undefined || v === null
    ? null
    : typeof v === 'string'
      ? v
      : typeof v === 'number' || typeof v === 'boolean'
        ? String(v)
        : JSON.stringify(v);

const addDays = (day: string, n: number): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const addYears = (day: string, n: number): string => {
  const d = new Date(`${day}T00:00:00Z`);
  const month = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() + n);
  // 29 February a year away is 28 February.
  if (d.getUTCMonth() !== month) d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
};
const daysBetween = (a: string, b: string): number =>
  Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86_400_000);

/** The period just before: as long as this one, or a year earlier for an as-of report. */
export function previousPeriod(period: ReportProps['period'], p: ReportPeriod): ReportPeriod {
  if (period === 'asOf') return { to: addYears(p.to, -1) };
  const from = p.from ?? p.to;
  const length = daysBetween(from, p.to) + 1;
  return { from: addDays(from, -length), to: addDays(from, -1) };
}

/** The period to compare with, if any. */
export function comparisonPeriod(period: ReportProps['period'], p: ReportPeriod, compare: CompareWith): ReportPeriod | undefined {
  if (compare === 'none' || period === 'none') return undefined;
  if (compare === 'previous') return previousPeriod(period, p);
  return { ...(p.from !== undefined ? { from: addYears(p.from, -1) } : {}), to: addYears(p.to, -1) };
}

// ------------------------------------------------------------------------------------ buckets

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const CALENDAR_BUCKETS: readonly GroupBucket[] = ['day', 'week', 'month', 'quarter', 'year'];

/** The first day of the bucket a day falls in. */
function bucketStart(day: string, b: GroupBucket): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (b === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  if (b === 'month' || b === 'quarter' || b === 'year') {
    d.setUTCDate(1);
    if (b === 'quarter') d.setUTCMonth(Math.floor(d.getUTCMonth() / 3) * 3);
    if (b === 'year') d.setUTCMonth(0);
  }
  return d.toISOString().slice(0, 10);
}
function nextBucket(day: string, b: GroupBucket): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (b === 'day') d.setUTCDate(d.getUTCDate() + 1);
  else if (b === 'week') d.setUTCDate(d.getUTCDate() + 7);
  else d.setUTCMonth(d.getUTCMonth() + (b === 'month' ? 1 : b === 'quarter' ? 3 : 12));
  return d.toISOString().slice(0, 10);
}
/** Every bucket of a period, at most 400. */
function bucketsOf(p: ReportPeriod, b: GroupBucket): string[] {
  if (b === 'weekday') return ['1', '2', '3', '4', '5', '6', '7'];
  if (b === 'hour') return Array.from({ length: 24 }, (_, i) => String(i));
  if (p.from === undefined) return [];
  const out: string[] = [];
  for (let d = bucketStart(p.from, b); d <= p.to && out.length < 400; d = nextBucket(d, b)) out.push(d);
  return out;
}
export function bucketLabel(key: string, b: GroupBucket): string {
  if (b === 'weekday') return WEEKDAYS[Number(key) - 1] ?? key;
  if (b === 'hour') return `${key.padStart(2, '0')}:00`;
  const [y = '', m = '1', d = '1'] = key.split('-');
  const month = MONTHS[Number(m) - 1] ?? m;
  if (b === 'year') return y;
  if (b === 'quarter') return `Q${String(Math.floor((Number(m) - 1) / 3) + 1)} ${y}`;
  if (b === 'month') return `${month} ${y}`;
  if (b === 'week') return `Week of ${String(Number(d))} ${month} ${y}`;
  return `${String(Number(d))} ${month} ${y}`;
}

// ------------------------------------------------------------------------------------ shared

interface Ctx {
  readonly period: ReportProps['period'];
  readonly current: ReportPeriod;
  readonly previous?: ReportPeriod;
  readonly data: ReportData;
}

function pathsFor(m: ObjectModel, data: ReportData, object: string) {
  return (p: string): FieldPath => {
    const [first = '', second] = p.split('.');
    if (second === undefined) return { field: first };
    const target = m.fields.find((f) => f.key === first)?.target;
    const tm = target !== undefined ? data.model(target) : undefined;
    if (m.withheld?.keys.has(first) === true) throw noSuchField(m, first);
    if (!tm) throw new DomainError('VALIDATION_FAILED', `${object} has no relation "${first}"`);
    return { field: second, via: { relation: first, model: tm } };
  };
}

/** A value relative to the report's date ({ days: -30 }) becomes a day of the period it is run for. */
const resolveValue = (v: unknown, p: ReportPeriod): unknown =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && 'days' in v ? addDays(p.to, (v as { days: number }).days) : v;

type Filters = StatementDataset['filter'];

function filtersFor(path: (p: string) => FieldPath, fs: Filters, p: ReportPeriod) {
  return (fs ?? []).map((f) => ({ ...path(f.field), op: f.op, value: resolveValue(f.value, p) }));
}

function dateFilterFor(path: (p: string) => FieldPath, date: string | undefined, period: ReportProps['period'], p: ReportPeriod) {
  if (date === undefined || period === 'none') return [];
  const d = path(date);
  return [
    ...(p.from !== undefined && period === 'range' ? [{ ...d, op: 'gte' as const, value: p.from }] : []),
    { ...d, op: 'lte' as const, value: p.to },
  ];
}

const relationsOf = (paths: readonly string[]): string[] => [
  ...new Set(paths.filter((p) => p.includes('.')).map((p) => p.split('.')[0] ?? '')),
];

// ------------------------------------------------------------------------------------ statement

async function runStatement(ds: StatementDataset, ctx: Ctx): Promise<StatementResult> {
  const { data, period, current, previous } = ctx;
  const m = data.model(ds.object);
  if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${ds.object}"`);
  const path = pathsFor(m, data, ds.object);
  // Comparison columns show only while comparing.
  const columns = ds.columns.filter((c) => (c.when ?? 'current') === 'current' || previous !== undefined);
  const relatedRestrict = await data.relatedRestrict(
    m,
    relationsOf([
      ds.date,
      ...(ds.filter ?? []).map((f) => f.field),
      ...ds.elements.flatMap((e) => [...(e.filter ?? []).map((f) => f.field), e.by ?? '']),
    ]),
  );
  const restrict = await data.restrict(m);
  const sums = Object.entries(ds.sums).map(([name, field]) => ({ name, field }));
  const valueOf = (row: GroupRow): string | null => {
    let v: string | null = null;
    for (const n of ds.value.add) v = dec.add(v, row.sums[n] ?? null);
    for (const n of ds.value.subtract ?? []) v = dec.add(v, dec.neg(row.sums[n] ?? null));
    return v;
  };
  let currency: string | null = null;
  const noteCurrency = (row: GroupRow): void => {
    for (const c of Object.values(row.currencies)) {
      if (c === null) continue;
      if (currency !== null && currency !== c)
        throw new DomainError('VALIDATION_FAILED', 'The report adds up amounts in several currencies');
      currency = c;
    }
  };
  const cell = (show: string, row: GroupRow | undefined, sign: 1 | -1): string | null => {
    if (!row) return null;
    if (show === 'value' || show === 'positive' || show === 'negative') {
      const v = sign === -1 ? dec.neg(valueOf(row)) : valueOf(row);
      if (show === 'value') return v;
      if (show === 'positive') return dec.sign(v) > 0 ? v : null;
      return dec.sign(v) < 0 ? dec.neg(v) : null;
    }
    return row.sums[show] ?? null;
  };
  const byId = new Map<string, ReportRow>();
  const ordered = [...ds.elements].filter((e) => e.hidden !== true).sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  for (const e of ordered) {
    if (e.kind === 'heading') {
      byId.set(e.id, { id: e.id, kind: e.kind, label: e.label, cells: {}, lines: [] });
      continue;
    }
    if (e.kind === 'total') continue;
    const sign = e.sign ?? 1;
    const groupBy = e.by !== undefined ? [path(e.by)] : [];
    const results = new Map<string, Map<string | null, GroupRow>>();
    for (const when of ['current', 'previous'] as const) {
      const p = when === 'current' ? current : previous;
      if (!p || !columns.some((c) => (c.when ?? 'current') === when)) continue;
      const found = await data.groups(m, {
        groupBy,
        sums,
        filter: [
          ...filtersFor(path, ds.filter, p),
          ...filtersFor(path, e.filter, p),
          ...dateFilterFor(path, ds.date, period === 'none' ? 'asOf' : period, p),
        ],
        ...(restrict ? { restrict } : {}),
        relatedRestrict,
        ...(data.timeZone !== undefined ? { timeZone: data.timeZone } : {}),
        ...(data.baseCurrency !== undefined
          ? { inBase: { currency: data.baseCurrency, ...(ds.date !== undefined ? { date: path(ds.date) } : {}) } }
          : {}),
      });
      for (const g of found) noteCurrency(g);
      results.set(when, new Map(found.map((g) => [keyText(g.keys[0]), g])));
    }
    const keys = [...new Set([...results.values()].flatMap((x) => [...x.keys()]))];
    const by = groupBy[0];
    const byModel = by?.via?.model ?? m;
    const byField = by ? byModel.fields.find((f) => f.key === by.field) : undefined;
    const target = byField?.type === 'relation' && byField.target !== undefined ? data.model(byField.target) : undefined;
    const names = target
      ? await data.labels(
          target,
          keys.filter((k): k is string => k !== null),
          e.labelFields ?? [],
        )
      : byField?.type === 'person'
        ? await peopleNames(data)
        : new Map((byField?.options ?? []).map((o) => [o.id, o.label] as const));
    const lines: ReportLine[] = keys
      .map((key) => {
        const cells: Record<string, string | null> = {};
        for (const c of columns) cells[c.id] = cell(c.show, results.get(c.when ?? 'current')?.get(key), sign);
        return {
          key,
          label: key === null ? (by ? 'None' : e.label) : (names.get(key) ?? (target ? 'Deleted, or not visible to you' : key)),
          cells,
          ...(target && key !== null ? { record: { object: target.object.key, id: key } } : {}),
        };
      })
      .filter((l) => e.hideEmpty !== true || Object.values(l.cells).some((v) => dec.sign(v) !== 0))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    const cells: Record<string, string | null> = {};
    for (const c of columns) cells[c.id] = lines.reduce<string | null>((s, l) => dec.add(s, l.cells[c.id] ?? null), null);
    byId.set(e.id, { id: e.id, kind: e.kind, label: e.label, cells, lines: by ? lines : [] });
  }
  const totals = ordered.filter((e) => e.kind === 'total');
  const pending = new Set(totals.map((e) => e.id));
  while (pending.size > 0) {
    const ready = totals.find((e) => pending.has(e.id) && (e.of ?? []).every((pt) => !pending.has(pt.row)));
    if (!ready) throw new DomainError('VALIDATION_FAILED', 'The report’s totals depend on each other');
    const cells: Record<string, string | null> = {};
    for (const c of columns) {
      let v: string | null = null;
      for (const pt of ready.of ?? []) {
        const part = byId.get(pt.row)?.cells[c.id] ?? null;
        v = dec.add(v, (pt.sign ?? 1) === -1 ? dec.neg(part) : part);
      }
      cells[c.id] = v;
    }
    byId.set(ready.id, { id: ready.id, kind: 'total', label: ready.label, cells, lines: [] });
    pending.delete(ready.id);
  }
  return {
    kind: 'statement',
    currency,
    columns: columns.map((c) => ({ id: c.id, label: c.label })),
    rows: ordered.map((e) => byId.get(e.id)).filter((x): x is ReportRow => x !== undefined),
  };
}

// ------------------------------------------------------------------------------------ groups

async function runGroups(ds: GroupsDataset, ctx: Ctx): Promise<GroupsResult> {
  const { data, period, current } = ctx;
  const m = data.model(ds.object);
  if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${ds.object}"`);
  const path = pathsFor(m, data, ds.object);
  const dims = ds.dimensions ?? [];
  const formulas = ds.formulas ?? [];
  // Comparing needs a date to place records in the other period.
  const previous = ds.date !== undefined ? ctx.previous : undefined;
  const relatedRestrict = await data.relatedRestrict(
    m,
    relationsOf([
      ...(ds.date !== undefined ? [ds.date] : []),
      ...(ds.filter ?? []).map((f) => f.field),
      ...dims.map((d) => d.field),
      ...ds.measures.flatMap((x) => (x.filter ?? []).map((f) => f.field)),
    ]),
  );
  const restrict = await data.restrict(m);
  const keys: GroupKey[] = dims.map((d) => ({ ...path(d.field), ...(d.bucket !== undefined ? { bucket: d.bucket } : {}) }));
  const measures = (p: ReportPeriod): GroupMeasure[] =>
    ds.measures.map((x) => ({
      name: x.id,
      op: x.op,
      ...(x.field !== undefined ? { field: x.field } : {}),
      ...(x.filter ? { filter: filtersFor(path, x.filter, p) } : {}),
    }));
  const base = (p: ReportPeriod): Omit<GroupQuery, 'groupBy'> => ({
    sums: [],
    measures: measures(p),
    filter: [...filtersFor(path, ds.filter, p), ...dateFilterFor(path, ds.date, period, p)],
    ...(restrict ? { restrict } : {}),
    relatedRestrict,
    ...(data.timeZone !== undefined ? { timeZone: data.timeZone } : {}),
    ...(data.baseCurrency !== undefined
      ? { inBase: { currency: data.baseCurrency, ...(ds.date !== undefined ? { date: path(ds.date) } : {}) } }
      : {}),
  });
  // Sorting by a measure and keeping the top is the database's job when nothing else is needed.
  const sortMeasure = ds.sort && ds.measures.some((x) => x.id === ds.sort?.by) ? ds.sort : undefined;
  const sqlTop = ds.top !== undefined && ds.other !== true && sortMeasure !== undefined && (ds.cumulative ?? []).length === 0;
  const run = async (p: ReportPeriod) => {
    const rows = await data.groups(m, {
      ...base(p),
      groupBy: keys,
      ...(sortMeasure ? { orderBy: { measure: sortMeasure.by, direction: sortMeasure.direction } } : {}),
      ...(sqlTop ? { top: ds.top } : {}),
    });
    const [total] = dims.length > 0 ? await data.groups(m, { ...base(p), groupBy: [] }) : rows;
    return { rows, total };
  };
  const now = await run(current);
  const then = previous ? await run(previous) : undefined;

  // Measure formats and the dataset's currency.
  const currencyOf = new Map<string, string | null>();
  const note = (r: GroupRow | undefined) => {
    for (const [k, c] of Object.entries(r?.currencies ?? {})) if (c !== null) currencyOf.set(k, c);
  };
  for (const r of [...now.rows, now.total, ...(then?.rows ?? []), then?.total]) note(r);
  const moneyField = (id: string): boolean => {
    const x = ds.measures.find((y) => y.id === id);
    const f = x?.field !== undefined ? m.fields.find((y) => y.key === x.field) : undefined;
    return f?.type === 'money' && ['sum', 'avg', 'min', 'max'].includes(x?.op ?? '');
  };
  const additive = (id: string): boolean => ['sum', 'count'].includes(ds.measures.find((y) => y.id === id)?.op ?? '');
  const anyCurrency = [...currencyOf.values()].find((c): c is string => c !== null) ?? data.baseCurrency ?? null;

  // Formulas, by the engine, over one row's measures; an empty result where a formula cannot be worked out.
  const types: Record<string, string> = {};
  for (const x of ds.measures) types[x.id] = moneyField(x.id) ? 'money' : 'number';
  const formulaCurrency = new Map<string, string>();
  const withFormulas = (values: Record<string, string | null>): Record<string, string | null> => {
    if (formulas.length === 0 || !data.evaluate) return values;
    const inputs: Record<string, unknown> = {};
    for (const x of ds.measures) {
      const v = values[x.id] ?? null;
      const isMoney = types[x.id] === 'money';
      const currency = currencyOf.get(x.id) ?? anyCurrency;
      // Nothing to count or add up is zero, so a formula over it still works out.
      const filled = v === null && additive(x.id) ? '0' : v;
      inputs[x.id] = filled === null ? null : isMoney ? (currency !== null ? { amount: filled, currency } : null) : filled;
    }
    const out = { ...values };
    const take = (id: string, r: unknown, format: string | undefined) => {
      if (r === null || r === undefined) out[id] = null;
      else if (typeof r === 'object' && 'amount' in r) {
        const money = r as { amount: string; currency: string };
        formulaCurrency.set(id, money.currency);
        out[id] = dec.fromExact(money.amount, 2);
      } else
        out[id] = dec.fromExact(typeof r === 'string' || typeof r === 'number' ? String(r) : JSON.stringify(r), format === 'money' ? 2 : 6);
    };
    let ready = false;
    try {
      const r = data.evaluate(formulas, types, inputs);
      for (const fm of formulas) take(fm.id, r[fm.id], fm.format);
      ready = true;
    } catch {
      // One formula failed (a division by zero): work them out one by one.
    }
    if (!ready) {
      const t2: Record<string, string> = { ...types };
      const in2: Record<string, unknown> = { ...inputs };
      for (const fm of formulas) {
        try {
          const r = data.evaluate([fm], t2, in2);
          take(fm.id, r[fm.id], fm.format);
        } catch {
          out[fm.id] = null;
        }
        const v = out[fm.id] ?? null;
        const money = formulaCurrency.get(fm.id);
        t2[fm.id] = money !== undefined ? 'money' : 'number';
        in2[fm.id] = v === null ? null : money !== undefined ? { amount: v, currency: money } : v;
      }
    }
    return out;
  };

  const names = await Promise.all(
    dims.map(async (d, i) => {
      if (d.bucket !== undefined) return (k: string) => bucketLabel(k, d.bucket as GroupBucket);
      const key = keys[i];
      const model = key?.via?.model ?? m;
      const f = model.fields.find((x) => x.key === key?.field);
      if (f?.type === 'relation' && f.target !== undefined) {
        const target = data.model(f.target);
        const ids = [
          ...new Set([...now.rows, ...(then?.rows ?? [])].map((r) => keyText(r.keys[i])).filter((v): v is string => v !== null)),
        ];
        const found = target ? await data.labels(target, ids, d.labelFields ?? []) : new Map<string, string>();
        return (k: string) => found.get(k) ?? 'Deleted, or not visible to you';
      }
      if (f?.type === 'person') {
        const people = await peopleNames(data);
        return (k: string) => people.get(k) ?? 'Someone who left';
      }
      if (f?.type === 'boolean') return (k: string) => (k === 'true' ? 'Yes' : 'No');
      const options = new Map((f?.options ?? []).map((o) => [o.id, o.label] as const));
      return (k: string) => options.get(k) ?? k;
    }),
  );
  const firstRelation = (() => {
    const key = keys[0];
    if (!key || dims[0]?.bucket !== undefined) return undefined;
    const f = (key.via?.model ?? m).fields.find((x) => x.key === key.field);
    return f?.type === 'relation' ? f.target : undefined;
  })();

  type Row = { keys: (string | null)[]; values: Record<string, string | null> };
  const toRows = (rs: GroupRow[]): Row[] => rs.map((r) => ({ keys: r.keys.map(keyText), values: { ...r.sums } }));
  let rows = toRows(now.rows);
  let prevRows = then ? toRows(then.rows) : undefined;

  // A calendar bucket on the dataset's own date shows every bucket of the period; weekdays and hours, all of them.
  const first = dims[0];
  const fillable =
    dims.length === 1 &&
    first?.bucket !== undefined &&
    (!CALENDAR_BUCKETS.includes(first.bucket) || (first.field === ds.date && period === 'range'));
  const empty = (): Record<string, string | null> => Object.fromEntries(ds.measures.map((x) => [x.id, additive(x.id) ? '0' : null]));
  const fill = (rs: Row[], p: ReportPeriod): Row[] => {
    const all = bucketsOf(p, first?.bucket as GroupBucket);
    if (all.length === 0) return rs;
    const byKey = new Map(rs.map((r) => [r.keys[0] ?? '', r]));
    return all.map((k) => byKey.get(k) ?? { keys: [k], values: empty() });
  };
  if (fillable) {
    rows = fill(rows, current);
    if (prevRows && previous) prevRows = fill(prevRows, previous);
  }

  // Formulas per row, then sorting by a formula or the label, top N and Other.
  rows = rows.map((r) => ({ ...r, values: withFormulas(r.values) }));
  if (prevRows) prevRows = prevRows.map((r) => ({ ...r, values: withFormulas(r.values) }));
  const label = (r: Row) => r.keys.map((k, i) => (k === null ? 'None' : (names[i]?.(k) ?? k))).join(' · ');
  if (ds.sort && !sortMeasure) {
    const by = ds.sort.by;
    const dir = ds.sort.direction === 'desc' ? -1 : 1;
    rows = [...rows].sort((a, b) => {
      if (by === 'key') return dir * label(a).localeCompare(label(b), undefined, { numeric: true });
      const x = a.values[by] ?? null;
      const y = b.values[by] ?? null;
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return dir * dec.sign(dec.add(x, dec.neg(y)));
    });
  } else if (sortMeasure && !sqlTop) {
    // The database ordered them already.
  }
  if (ds.top !== undefined && !sqlTop && rows.length > ds.top) {
    const kept = rows.slice(0, ds.top);
    if (ds.other === true) {
      const rest = rows.slice(ds.top);
      const values: Record<string, string | null> = {};
      for (const x of ds.measures)
        values[x.id] = additive(x.id) ? rest.reduce<string | null>((s, r) => dec.add(s, r.values[x.id] ?? null), null) : null;
      kept.push({ keys: dims.map((_, i) => (i === 0 ? '__other__' : null)), values: withFormulas(values) });
    }
    rows = kept;
  }
  // Running totals along the first dimension.
  for (const id of ds.cumulative ?? []) {
    for (const list of [rows, prevRows]) {
      if (!list) continue;
      let run: string | null = null;
      for (const r of list) {
        run = dec.add(run, r.values[id] ?? null);
        r.values[id] = run;
      }
    }
  }
  // The comparison: bucket by bucket where every bucket is there, else by the same value.
  const prevFor = (r: Row, i: number): Record<string, string | null> | undefined => {
    if (!prevRows) return undefined;
    if (fillable) return prevRows[i]?.values ?? empty();
    const k = JSON.stringify(r.keys);
    return prevRows.find((x) => JSON.stringify(x.keys) === k)?.values ?? empty();
  };
  const totalValues = withFormulas({ ...(now.total?.sums ?? empty()) });
  const totalPrev = then ? withFormulas({ ...(then.total?.sums ?? empty()) }) : undefined;
  const formatOf = (id: string): 'number' | 'money' | 'percent' => {
    const fm = formulas.find((f) => f.id === id);
    if (fm) return fm.format ?? (formulaCurrency.has(id) ? 'money' : 'number');
    return moneyField(id) ? 'money' : 'number';
  };
  return {
    kind: 'groups',
    dimensions: dims.map((d, i) => {
      const key = keys[i];
      const f = (key?.via?.model ?? m).fields.find((x) => x.key === key?.field);
      const colors = Object.fromEntries((f?.options ?? []).flatMap((o) => (o.color !== undefined ? [[o.id, o.color]] : [])));
      return {
        id: d.id,
        label: d.label ?? f?.label ?? d.id,
        ...(d.bucket !== undefined ? { bucket: d.bucket } : {}),
        ...(Object.keys(colors).length > 0 ? { colors } : {}),
      };
    }),
    measures: [
      ...ds.measures.map((x) => ({
        id: x.id,
        label: x.label,
        format: formatOf(x.id),
        currency: moneyField(x.id) ? (currencyOf.get(x.id) ?? anyCurrency) : null,
      })),
      ...formulas.map((fm) => ({
        id: fm.id,
        label: fm.label,
        format: formatOf(fm.id),
        currency: formatOf(fm.id) === 'money' ? (formulaCurrency.get(fm.id) ?? anyCurrency) : null,
      })),
    ],
    rows: rows.map((r, i) => {
      const prev = prevFor(r, i);
      const k0 = r.keys[0] ?? null;
      return {
        keys: r.keys,
        labels: r.keys.map((k, j) => (k === '__other__' ? 'Other' : k === null ? 'None' : (names[j]?.(k) ?? k))),
        values: r.values,
        ...(prev ? { previous: prev } : {}),
        ...(firstRelation !== undefined && k0 !== null && k0 !== '__other__' ? { record: { object: firstRelation, id: k0 } } : {}),
      };
    }),
    total: { values: totalValues, ...(totalPrev ? { previous: totalPrev } : {}) },
  };
}

// ------------------------------------------------------------------------------------ records

async function runRecords(ds: RecordsDataset, ctx: Ctx): Promise<RecordsResult> {
  const { data, period, current } = ctx;
  const m = data.model(ds.object);
  if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${ds.object}"`);
  if (!data.list) throw new DomainError('INTERNAL', 'Lists are not available here');
  const restrict = await data.restrict(m);
  const filter = [
    ...(ds.filter ?? []).map((f) => ({ field: f.field, op: f.op, value: resolveValue(f.value, current) })),
    ...(ds.date !== undefined && period !== 'none'
      ? [
          ...(current.from !== undefined && period === 'range' ? [{ field: ds.date, op: 'gte' as const, value: current.from }] : []),
          { field: ds.date, op: 'lte' as const, value: current.to },
        ]
      : []),
  ];
  const page = await data.list(m, {
    filter,
    ...(ds.sort ? { sort: [{ field: ds.sort.field, direction: ds.sort.direction }] } : {}),
    limit: ds.limit ?? 20,
    ...(restrict ? { restrict } : {}),
  });
  const columns = ds.fields
    .filter((k) => m.withheld?.keys.has(k) !== true)
    .map((k) => {
      const f = m.fields.find((x) => x.key === k);
      return { key: k, label: f?.label ?? k, type: f?.type ?? 'text' };
    });
  const names = new Map<string, ReadonlyMap<string, string>>();
  for (const c of columns) {
    const f = m.fields.find((x) => x.key === c.key);
    if (f?.type === 'relation' && f.target !== undefined) {
      const target = data.model(f.target);
      const ids = [...new Set(page.records.map((r) => r.values[c.key]).filter((v): v is string => typeof v === 'string'))];
      if (target) names.set(c.key, await data.labels(target, ids, []));
    } else if (f?.type === 'person') names.set(c.key, await peopleNames(data));
    else if (f?.options) names.set(c.key, new Map(f.options.map((o) => [o.id, o.label] as const)));
  }
  return {
    kind: 'records',
    object: ds.object,
    columns,
    records: page.records.map((r) => {
      const values: Record<string, unknown> = {};
      const labels: Record<string, string> = {};
      for (const c of columns) {
        const v = r.values[c.key] ?? null;
        values[c.key] = v;
        const n = typeof v === 'string' ? names.get(c.key)?.get(v) : undefined;
        if (n !== undefined) labels[c.key] = n;
      }
      return { id: r.id, values, labels };
    }),
  };
}

// ------------------------------------------------------------------------------------ report

/**
 * Run a report: each dataset its visible blocks show, for the period and the comparison period.
 * Holds no business rule: what is counted, added up, grouped and shown is the report's data.
 */
export async function runReport(
  id: string,
  r: ReportProps,
  current: ReportPeriod,
  data: ReportData,
  compare: CompareWith = r.compare ?? 'none',
): Promise<ReportResult> {
  if (r.period === 'range' && current.from === undefined) throw new DomainError('VALIDATION_FAILED', 'Give the first day of the period');
  if (current.from !== undefined && current.from > current.to)
    throw new DomainError('VALIDATION_FAILED', 'The period must end on or after its first day');
  const previous = comparisonPeriod(r.period, current, compare);
  const blocks = [...r.elements].filter((b) => b.hidden !== true);
  const ctx: Ctx = { period: r.period, current, ...(previous ? { previous } : {}), data };
  const datasets: Record<string, DatasetResult> = {};
  const withheld = new Set<string>();
  for (const dsId of new Set(blocks.map((b) => b.dataset).filter((d): d is string => d !== undefined))) {
    const ds = r.datasets[dsId];
    if (!ds) continue;
    try {
      datasets[dsId] =
        ds.kind === 'groups' ? await runGroups(ds, ctx) : ds.kind === 'statement' ? await runStatement(ds, ctx) : await runRecords(ds, ctx);
    } catch (e) {
      // Figures made of a field the reader does not see are left out, and the rest still shows.
      if (!isDomainError(e) || e.details['hidden'] !== true) throw e;
      withheld.add(dsId);
    }
  }
  return {
    report: id,
    name: r.name,
    ...(r.description !== undefined ? { description: r.description } : {}),
    period: r.period,
    current,
    compare: previous ? compare : 'none',
    ...(previous ? { previous } : {}),
    blocks: blocks.filter((b) => b.dataset === undefined || !withheld.has(b.dataset)),
    datasets,
    ...(withheld.size > 0 ? { withheld: true } : {}),
  };
}

const peopleNames = async (data: ReportData): Promise<ReadonlyMap<string, string>> =>
  new Map(((await data.people?.()) ?? []).map((p) => [p.id, p.name] as const));
