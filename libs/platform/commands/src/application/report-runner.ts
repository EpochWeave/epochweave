import type { ReportElement, ReportProps } from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import type { FieldPath, GroupQuery, GroupRow, ListQuery, ObjectModel } from '@ew/platform/data';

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
};

export interface ReportPeriod {
  readonly from?: string;
  readonly to: string;
}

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

export interface ReportResult {
  readonly report: string;
  readonly name: string;
  readonly description?: string;
  readonly period: ReportProps['period'];
  readonly current: ReportPeriod;
  readonly previous?: ReportPeriod;
  readonly currency: string | null;
  readonly columns: readonly { readonly id: string; readonly label: string }[];
  readonly rows: readonly ReportRow[];
}

/** What the runner needs from the data layer, already limited to what the caller may read. */
export interface ReportData {
  model(object: string): ObjectModel | undefined;
  groups(m: ObjectModel, q: GroupQuery): Promise<GroupRow[]>;
  /** Names of records of an object, by id; ones the caller may not read are left out. */
  labels(m: ObjectModel, ids: readonly string[], fields: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /** Read restrictions on related objects, by relation field of the reported object. */
  relatedRestrict(m: ObjectModel, relations: readonly string[]): Promise<Record<string, NonNullable<ListQuery['restrict']>>>;
  restrict(m: ObjectModel): Promise<ListQuery['restrict'] | undefined>;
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
const daysBetween = (a: string, b: string): number =>
  Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86_400_000);

/** The period just before: as long as this one, or a year earlier for an as-of report. */
export function previousPeriod(period: ReportProps['period'], p: ReportPeriod): ReportPeriod {
  if (period === 'asOf') {
    const d = new Date(`${p.to}T00:00:00Z`);
    d.setUTCFullYear(d.getUTCFullYear() - 1);
    return { to: d.toISOString().slice(0, 10) };
  }
  const from = p.from ?? p.to;
  const length = daysBetween(from, p.to) + 1;
  return { from: addDays(from, -length), to: addDays(from, -1) };
}

/**
 * Run a report: one grouped query per section and period, then signs and totals in exact decimals.
 * Holds no business rule: what is added, subtracted, grouped and totalled is the report's data.
 */
export async function runReport(id: string, r: ReportProps, current: ReportPeriod, data: ReportData): Promise<ReportResult> {
  const m = data.model(r.object);
  if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${r.object}"`);
  if (r.period === 'range' && current.from === undefined) throw new DomainError('VALIDATION_FAILED', 'Give the first day of the period');
  if (current.from !== undefined && current.from > current.to)
    throw new DomainError('VALIDATION_FAILED', 'The period must end on or after its first day');
  const previous = r.columns.some((c) => c.when === 'previous') ? previousPeriod(r.period, current) : undefined;
  const path = (p: string): FieldPath => {
    const [first = '', second] = p.split('.');
    if (second === undefined) return { field: first };
    const target = m.fields.find((f) => f.key === first)?.target;
    const tm = target !== undefined ? data.model(target) : undefined;
    if (!tm) throw new DomainError('VALIDATION_FAILED', `${r.object} has no relation "${first}"`);
    return { field: second, via: { relation: first, model: tm } };
  };
  // A value relative to the report's date ({ days: -30 }) becomes a day of the period it is run for.
  const resolve = (v: unknown, p: ReportPeriod): unknown =>
    typeof v === 'object' && v !== null && !Array.isArray(v) && 'days' in v ? addDays(p.to, Number((v as { days: number }).days)) : v;
  const filters = (fs: ReportProps['filter'], p: ReportPeriod) =>
    (fs ?? []).map((f) => ({ ...path(f.field), op: f.op, value: resolve(f.value, p) }));
  const relations = new Set<string>();
  for (const p of [
    r.date,
    ...(r.filter ?? []).map((f) => f.field),
    ...r.elements.flatMap((e) => [...(e.filter ?? []).map((f) => f.field), e.by ?? '']),
  ])
    if (p.includes('.')) relations.add(p.split('.')[0] ?? '');
  const relatedRestrict = await data.relatedRestrict(m, [...relations]);
  const restrict = await data.restrict(m);
  const sums = Object.entries(r.sums).map(([name, field]) => ({ name, field }));
  const dateFilter = (p: ReportPeriod) => {
    const d = path(r.date);
    return [
      ...(p.from !== undefined && r.period === 'range' ? [{ ...d, op: 'gte' as const, value: p.from }] : []),
      { ...d, op: 'lte' as const, value: p.to },
    ];
  };
  const valueOf = (row: GroupRow): string | null => {
    let v: string | null = null;
    for (const n of r.value.add) v = dec.add(v, row.sums[n] ?? null);
    for (const n of r.value.subtract ?? []) v = dec.add(v, dec.neg(row.sums[n] ?? null));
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
  /** The cell a column shows for one group, the row's sign applied to signed values. */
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
  const ordered = [...r.elements].filter((e) => e.hidden !== true).sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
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
      if (!p || !r.columns.some((c) => (c.when ?? 'current') === when)) continue;
      const found = await data.groups(m, {
        groupBy,
        sums,
        filter: [...filters(r.filter, p), ...filters(e.filter, p), ...dateFilter(p)],
        ...(restrict ? { restrict } : {}),
        relatedRestrict,
      });
      for (const g of found) noteCurrency(g);
      results.set(when, new Map(found.map((g) => [keyText(g.keys[0]), g])));
    }
    const keys = [...new Set([...results.values()].flatMap((x) => [...x.keys()]))];
    // Name each line: a relation's records by their fields, a choice by its label.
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
      : new Map((byField?.options ?? []).map((o) => [o.id, o.label] as const));
    const lines: ReportLine[] = keys
      .map((key) => {
        const cells: Record<string, string | null> = {};
        for (const c of r.columns) cells[c.id] = cell(c.show, results.get(c.when ?? 'current')?.get(key), sign);
        return {
          key,
          label: key === null ? (by ? 'None' : e.label) : (names.get(key) ?? (target ? 'Not visible to you' : key)),
          cells,
          ...(target && key !== null ? { record: { object: target.object.key, id: key } } : {}),
        };
      })
      .filter((l) => e.hideEmpty !== true || Object.values(l.cells).some((v) => dec.sign(v) !== 0))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    const cells: Record<string, string | null> = {};
    for (const c of r.columns) cells[c.id] = lines.reduce<string | null>((s, l) => dec.add(s, l.cells[c.id] ?? null), null);
    byId.set(e.id, { id: e.id, kind: e.kind, label: e.label, cells, lines: by ? lines : [] });
  }
  // Totals, in an order where every part is ready (the pipeline refuses circles).
  const totals = ordered.filter((e) => e.kind === 'total');
  const pending = new Set(totals.map((e) => e.id));
  while (pending.size > 0) {
    const ready = totals.find((e) => pending.has(e.id) && (e.of ?? []).every((p) => !pending.has(p.row)));
    if (!ready) throw new DomainError('VALIDATION_FAILED', 'The report’s totals depend on each other');
    const cells: Record<string, string | null> = {};
    for (const c of r.columns) {
      let v: string | null = null;
      for (const p of ready.of ?? []) {
        const part = byId.get(p.row)?.cells[c.id] ?? null;
        v = dec.add(v, (p.sign ?? 1) === -1 ? dec.neg(part) : part);
      }
      cells[c.id] = v;
    }
    byId.set(ready.id, { id: ready.id, kind: 'total', label: ready.label, cells, lines: [] });
    pending.delete(ready.id);
  }
  // Rows in the report's order, totals where they were defined.
  const out = ordered.map((e) => byId.get(e.id)).filter((x): x is ReportRow => x !== undefined);
  return {
    report: id,
    name: r.name,
    ...(r.description !== undefined ? { description: r.description } : {}),
    period: r.period,
    current,
    ...(previous ? { previous } : {}),
    currency,
    columns: r.columns.map((c) => ({ id: c.id, label: c.label })),
    rows: out,
  };
}
