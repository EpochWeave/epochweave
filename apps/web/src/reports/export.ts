import { KIND_LABEL, blockMeasures, type DatasetResult, type Measure, type ReportResult } from './result';
import { workbook, type XlsxCell, type XlsxSheet } from './xlsx';

/** A block's figures as a table: a header row, then the rows, exact values kept. */
export function blockTable(result: ReportResult, blockId: string): XlsxSheet | undefined {
  const b = result.blocks.find((x) => x.id === blockId);
  if (!b || b.kind === 'text') return undefined;
  const ds: DatasetResult | undefined = b.dataset !== undefined ? result.datasets[b.dataset] : undefined;
  if (!ds) return undefined;
  const name = b.title ?? KIND_LABEL[b.kind];
  const value = (v: string | null | undefined, m: Pick<Measure, 'format'>): XlsxCell =>
    v === null || v === undefined || v === '' ? null : { value: Number(v), format: m.format };
  if (ds.kind === 'statement') {
    const rows: XlsxCell[][] = [['', ...ds.columns.map((c) => c.label)]];
    const money = { format: 'money' as const };
    for (const r of ds.rows) {
      if (r.kind === 'heading') rows.push([r.label]);
      else if (r.lines.length === 0) rows.push([r.label, ...ds.columns.map((c) => value(r.cells[c.id], money))]);
      else {
        rows.push([r.label]);
        for (const l of r.lines) rows.push([`  ${l.label}`, ...ds.columns.map((c) => value(l.cells[c.id], money))]);
        rows.push([`Total ${r.label.toLowerCase()}`, ...ds.columns.map((c) => value(r.cells[c.id], money))]);
      }
    }
    return { name, rows };
  }
  if (ds.kind === 'records') {
    const rows: XlsxCell[][] = [ds.columns.map((c) => c.label)];
    for (const r of ds.records)
      rows.push(
        ds.columns.map((c) => {
          const label = r.labels[c.key];
          if (label !== undefined) return label;
          const v = r.values[c.key];
          if (v === null || v === undefined) return null;
          if (typeof v === 'object' && 'amount' in v) return { value: Number((v as { amount: string }).amount), format: 'money' };
          if (typeof v === 'number') return v;
          if (typeof v === 'boolean') return v ? 'Yes' : 'No';
          return typeof v === 'string' ? v : JSON.stringify(v);
        }),
      );
    return { name, rows };
  }
  const measures = b.kind === 'table' && (b.measures ?? []).length === 0 ? ds.measures : blockMeasures(b, ds);
  const compared = ds.rows.some((r) => r.previous);
  const head: XlsxCell[] = [
    ...ds.dimensions.map((d) => d.label),
    ...measures.flatMap((m) => [
      m.format === 'money' && m.currency ? `${m.label} (${m.currency})` : m.label,
      ...(compared ? [`${m.label}, before`] : []),
    ]),
  ];
  const rows: XlsxCell[][] = [head];
  for (const r of ds.rows)
    rows.push([...r.labels, ...measures.flatMap((m) => [value(r.values[m.id], m), ...(compared ? [value(r.previous?.[m.id], m)] : [])])]);
  rows.push([
    ...ds.dimensions.map((_, i) => (i === 0 ? 'Total' : '')),
    ...measures.flatMap((m) => [value(ds.total.values[m.id], m), ...(compared ? [value(ds.total.previous?.[m.id], m)] : [])]),
  ]);
  if (ds.dimensions.length === 0) rows.splice(1, rows.length - 2);
  return { name, rows };
}

const describe = (p: { from?: string; to: string }): string => (p.from !== undefined ? `${p.from} to ${p.to}` : `as of ${p.to}`);
const fileName = (r: ReportResult, ext: string): string => `${r.name} ${describe(r.current)}.${ext}`.replace(/[^\p{L}\p{N} ._-]/gu, '');

function save(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** The whole report as an Excel workbook: a sheet per block, numbers as numbers. */
export function downloadWorkbook(r: ReportResult): void {
  const sheets = r.blocks.map((b) => blockTable(r, b.id)).filter((s): s is XlsxSheet => s !== undefined);
  const about: XlsxSheet = {
    name: 'About',
    rows: [['Report', r.name], ['Period', describe(r.current)], ...(r.previous ? [['Compared with', describe(r.previous)]] : [])],
  };
  save(
    new Blob([workbook([...sheets, about]) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    fileName(r, 'xlsx'),
  );
}

const quote = (v: string): string => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** The report's tables as one CSV file, a blank line between blocks. */
export function downloadCsv(r: ReportResult): void {
  const parts: string[] = [];
  for (const b of r.blocks) {
    const t = blockTable(r, b.id);
    if (!t) continue;
    parts.push(
      [
        quote(t.name),
        ...t.rows.map((row) => row.map((c) => (c === null ? '' : typeof c === 'object' ? String(c.value) : quote(String(c)))).join(',')),
      ].join('\n'),
    );
  }
  save(new Blob([parts.join('\n\n')], { type: 'text/csv' }), fileName(r, 'csv'));
}
