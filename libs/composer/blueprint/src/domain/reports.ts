import type { GroupsDataset, ReportBlock, ReportDataset, ReportProps } from '@ew/shared/contracts';
import type { BlueprintReport, BlueprintReportPart } from './blueprint';
import { compileFilters } from './filters';
import type { NamedObject, Setup } from './setup';

type Row = 'figures' | 'charts' | 'tables';
/** Figures come first, then charts side by side, then tables as wide as the page. */
const ROWS: readonly Row[] = ['figures', 'charts', 'tables'];
const BLOCKS = {
  number: { kind: 'kpi', row: 'figures' },
  bars: { kind: 'bar', row: 'charts' },
  line: { kind: 'line', row: 'charts' },
  share: { kind: 'donut', row: 'charts' },
  table: { kind: 'table', row: 'tables' },
  list: { kind: 'table', row: 'tables' },
} as const satisfies Record<BlueprintReportPart['show'], { readonly kind: ReportBlock['kind']; readonly row: Row }>;

/** How wide each of so many blocks is, of twelve columns, so that no row ends in a gap. */
function widths(row: Row, count: number): (3 | 4 | 6 | 12)[] {
  const across = row === 'tables' ? 1 : row === 'charts' ? 2 : count % 4 === 0 ? 4 : count % 3 === 0 ? 3 : 2;
  const wide = { 1: 12, 2: 6, 3: 4, 4: 3 } as const;
  const alone = count % across === 1 && across > 1;
  return Array.from({ length: count }, (_, i) => (alone && i === count - 1 ? 12 : wide[across]));
}

const OPS = { count: 'count', sum: 'sum', average: 'avg' } as const;
const NUMBERS = new Set(['integer', 'decimal', 'money']);
const DATES = new Set(['date', 'datetime']);
/** Bars and shares beyond these are added up as "Other", so that a long list stays readable. */
const MOST_BARS = 12;
const LONGEST_LIST = 50;

export function compileReport(r: BlueprintReport, setup: Setup): ReportProps {
  const datasets: Record<string, ReportDataset> = {};
  const blocks: { readonly row: Row; readonly block: ReportBlock }[] = [];
  let dated = false;
  for (const [i, part] of r.parts.entries()) {
    const where = `Report "${r.name}", ${part.title}`;
    const o = setup.object(part.of, where);
    const made = o && dataset(part, o, setup, where);
    if (!made) continue;
    const id = `part${String(i + 1)}`;
    datasets[id] = made;
    dated ||= made.date !== undefined;
    const { kind, row } = BLOCKS[part.show];
    blocks.push({ row, block: { id, kind, title: part.title, dataset: id } });
  }
  const elements = ROWS.flatMap((row) => {
    const inRow = blocks.filter((b) => b.row === row);
    const wide = widths(row, inRow.length);
    return inRow.map(({ block }, i): ReportBlock => ({ ...block, width: wide[i] ?? 12 }));
  }).map((block, position) => ({ ...block, position }));
  return {
    name: r.name,
    ...(r.description !== undefined ? { description: r.description } : {}),
    period: dated ? 'range' : 'none',
    ...(dated ? { defaultPeriod: 'last12Months' as const } : {}),
    datasets,
    elements,
  };
}

function dataset(part: BlueprintReportPart, o: NamedObject, setup: Setup, where: string): ReportDataset | undefined {
  const filter = compileFilters(part.where, o, setup, where).map(({ path, op, value }) => ({ field: path, op, value }));
  const date = part.date !== undefined ? setup.field(o, part.date, where, 0) : undefined;
  if (date && !DATES.has(date.field.type)) {
    setup.problem(where, `"${part.date ?? ''}" is not a date`);
    return undefined;
  }
  const shared = { object: o.key, ...(date ? { date: date.path } : {}), ...(filter.length > 0 ? { filter } : {}) };

  if (part.show === 'list') {
    const fields = (part.fields ?? []).flatMap((name) => setup.field(o, name, where, 0)?.path ?? []);
    if (fields.length === 0) {
      setup.problem(where, 'a list needs the fields to show');
      return undefined;
    }
    return {
      kind: 'records',
      ...shared,
      fields,
      limit: LONGEST_LIST,
      ...(date ? { sort: { field: date.path, direction: 'desc' as const } } : {}),
    };
  }

  const measures = (part.measures ?? [{ is: 'count' as const }]).flatMap((m, i): GroupsDataset['measures'] => {
    const id = `value${String(i + 1)}`;
    if (m.is === 'count') return [{ id, label: o.plural, op: OPS.count }];
    const f = m.field !== undefined ? setup.fieldNamed(o, m.field) : undefined;
    if (!f || !NUMBERS.has(f.type)) {
      setup.problem(where, `${o.name} has no number or money field "${m.field ?? ''}" to ${m.is === 'sum' ? 'add up' : 'average'}`);
      return [];
    }
    return [{ id, label: m.is === 'average' ? `Average ${f.name.toLowerCase()}` : f.name, op: OPS[m.is], field: f.key }];
  });
  if (measures.length === 0) return undefined;
  if (part.show === 'number') return { kind: 'groups', ...shared, measures };

  const by = part.by !== undefined ? setup.field(o, part.by, where) : undefined;
  if (!by) {
    if (part.by === undefined) setup.problem(where, 'say what it is split by');
    return undefined;
  }
  const time = DATES.has(by.field.type);
  if (part.show === 'line' && !time) {
    setup.problem(where, `a line needs a date to go along, and "${part.by ?? ''}" is not one; use bars`);
    return undefined;
  }
  const dimension = { id: 'by', label: by.field.name, field: by.path, ...(time ? { bucket: part.every ?? ('month' as const) } : {}) };
  const averaged = measures.some((m) => m.op === 'avg');
  return {
    kind: 'groups',
    ...shared,
    dimensions: [dimension],
    measures,
    ...(time ? {} : { sort: { by: 'value1', direction: 'desc' as const } }),
    ...(time || part.show === 'table' ? {} : { top: MOST_BARS, ...(averaged ? {} : { other: true }) }),
  };
}
