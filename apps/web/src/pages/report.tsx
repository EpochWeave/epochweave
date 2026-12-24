import {
  Button,
  EmptyState,
  Input,
  OptionSelect,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
  formatMoney,
  formatNumber,
} from '@ew/ui/components';
import { Download } from 'lucide-react';
import { useMemo, type ReactElement } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ErrorNote, Loading, PageHeader } from '../app/ui';
import { useRead, useWorkspace } from '../app/workspace';
import { AS_OF_PRESETS, RANGE_PRESETS, asOfFor, rangeFor, todayIn } from '../domain/periods';
import { NotFound } from './not-found';

interface Line {
  readonly key: string | null;
  readonly label: string;
  readonly cells: Readonly<Record<string, string | null>>;
  readonly record?: { readonly object: string; readonly id: string };
}
interface Row {
  readonly id: string;
  readonly kind: 'section' | 'total' | 'heading';
  readonly label: string;
  readonly cells: Readonly<Record<string, string | null>>;
  readonly lines: readonly Line[];
}
interface Result {
  readonly name: string;
  readonly period: 'range' | 'asOf';
  readonly current: { readonly from?: string; readonly to: string };
  readonly previous?: { readonly from?: string; readonly to: string };
  readonly currency: string | null;
  readonly columns: readonly { readonly id: string; readonly label: string }[];
  readonly rows: readonly Row[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A report, calculated when opened for the period chosen: presets or exact dates, kept in the
 * address so a report can be shared as it is. Each account line opens its record.
 */
export function ReportPage(): ReactElement {
  const { report = '' } = useParams();
  const { id: ws, meta, settings } = useWorkspace();
  const def = meta.report(`report:${report}`);
  const [params, setParams] = useSearchParams();
  const today = todayIn(settings.timeZone);
  const range = def?.props.period === 'range';
  // The period: an explicit from/to in the address, else the preset (this month, or today).
  const preset = params.get('preset') ?? (params.has('to') ? 'custom' : range ? 'thisMonth' : 'today');
  const custom = preset === 'custom';
  const period = useMemo(() => {
    if (custom) {
      const to = params.get('to') ?? today;
      const from = params.get('from') ?? to;
      return range ? { from, to } : { to };
    }
    if (range) return rangeFor(RANGE_PRESETS.find((p) => p.id === preset)?.id ?? 'thisMonth', today);
    return { to: asOfFor(AS_OF_PRESETS.find((p) => p.id === preset)?.id ?? 'today', today) };
  }, [custom, params, preset, range, today]);
  const valid = DAY.test(period.to) && (!('from' in period) || (DAY.test(period.from) && period.from <= period.to));
  const result = useRead<Result>(
    'reports.run',
    { report: `report:${report}`, ...period },
    { enabled: def !== undefined && valid, keepPrevious: true },
  );
  if (!def) return <NotFound />;

  const set = (next: Record<string, string | undefined>): void => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === undefined) p.delete(k);
      else p.set(k, v);
    }
    setParams(p, { replace: true });
  };
  const money = (v: string | null): string => {
    if (v === null) return '';
    const c = result.data?.currency;
    return c ? formatMoney({ amount: v, currency: c }) : formatNumber(v);
  };
  const columns = result.data?.columns ?? def.props.columns.map((c) => ({ id: c.id, label: c.label }));
  const presets = range ? RANGE_PRESETS : AS_OF_PRESETS;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title={def.props.name}
        {...(def.props.description !== undefined ? { description: def.props.description } : {})}
        actions={
          <Button
            variant="outline"
            disabled={!result.data}
            onClick={() => {
              if (result.data) download(result.data);
            }}
          >
            <Download aria-hidden />
            Download CSV
          </Button>
        }
      />
      <div role="group" aria-label="Period" className="flex flex-wrap items-end gap-3 px-6 pb-4 md:px-8">
        <label className="flex flex-col gap-1 text-sm text-ink-muted">
          {range ? 'Period' : 'As of'}
          <OptionSelect
            aria-label={range ? 'Period' : 'As of'}
            value={preset}
            onValueChange={(v) => {
              set(
                v === 'custom'
                  ? { preset: v, ...('from' in period ? { from: period.from } : {}), to: period.to }
                  : { preset: v, from: undefined, to: undefined },
              );
            }}
            options={[
              ...presets.map((p) => ({ value: p.id, label: p.label })),
              { value: 'custom', label: range ? 'Custom dates' : 'A date' },
            ]}
            className="w-48"
          />
        </label>
        {custom && range ? (
          <label className="flex flex-col gap-1 text-sm text-ink-muted">
            From
            <Input
              type="date"
              aria-label="From"
              value={'from' in period ? period.from : ''}
              onChange={(e) => {
                set({ from: e.target.value });
              }}
              className="w-40"
            />
          </label>
        ) : null}
        {custom ? (
          <label className="flex flex-col gap-1 text-sm text-ink-muted">
            {range ? 'To' : 'Date'}
            <Input
              type="date"
              aria-label={range ? 'To' : 'Date'}
              value={period.to}
              onChange={(e) => {
                set({ to: e.target.value });
              }}
              className="w-40"
            />
          </label>
        ) : null}
        <p className="pb-2 text-sm text-ink-muted" aria-live="polite">
          {describe(period)}
          {result.data?.previous ? `, compared with ${describe(result.data.previous)}` : ''}
        </p>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-6 pb-8 md:px-8">
        {!valid ? <ErrorNote error={new Error('The period must end on or after its first day')} /> : null}
        {result.error ? <ErrorNote error={result.error} /> : null}
        {result.isLoading ? (
          <Loading />
        ) : result.data &&
          result.data.rows.every(
            (r) => r.kind !== 'section' || (r.lines.length === 0 && Object.values(r.cells).every((v) => v === null)),
          ) ? (
          <EmptyState title="Nothing posted in this period">Figures appear here once entries are posted.</EmptyState>
        ) : result.data ? (
          <div className="overflow-hidden rounded-lg border border-hairline bg-surface">
            <Table aria-label={def.props.name} className={cn('tabular-nums', result.isFetching && 'opacity-70')}>
              <TableHeader>
                <TableRow className="bg-head-band hover:bg-head-band">
                  <TableHead className="w-full pl-4">
                    <span className="sr-only">Line</span>
                  </TableHead>
                  {columns.map((c) => (
                    <TableHead key={c.id} className="whitespace-nowrap pr-4 text-right">
                      {c.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>{result.data.rows.flatMap((r) => rowsOf(r, columns, money, ws))}</TableBody>
            </Table>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function describe(p: { from?: string; to: string }): string {
  return p.from !== undefined ? `${p.from} to ${p.to}` : `as of ${p.to}`;
}

/** Table rows for one report row: a heading, a section with its lines and total, or a total. */
function rowsOf(
  r: Row,
  columns: readonly { id: string; label: string }[],
  money: (v: string | null) => string,
  ws: string,
): ReactElement[] {
  const cells = (values: Readonly<Record<string, string | null>>, strong = false): ReactElement[] =>
    columns.map((c) => {
      const v = values[c.id] ?? null;
      return (
        <TableCell
          key={c.id}
          className={cn('whitespace-nowrap pr-4 text-right', strong && 'font-semibold', v === null && 'text-ink-faint')}
        >
          {v === null ? '—' : money(v)}
        </TableCell>
      );
    });
  if (r.kind === 'heading')
    return [
      <TableRow key={r.id} className="hover:bg-transparent">
        <TableCell colSpan={columns.length + 1} className="pt-5 pl-4 text-base font-semibold text-ink">
          {r.label}
        </TableCell>
      </TableRow>,
    ];
  if (r.kind === 'total')
    return [
      <TableRow key={r.id} className="border-t-2 border-ink/20 bg-ink/[0.02] hover:bg-ink/[0.02]">
        <TableCell className="pl-4 font-semibold text-ink">{r.label}</TableCell>
        {cells(r.cells, true)}
      </TableRow>,
    ];
  if (r.lines.length === 0)
    return [
      <TableRow key={r.id}>
        <TableCell className="pl-4 text-ink">{r.label}</TableCell>
        {cells(r.cells)}
      </TableRow>,
    ];
  return [
    <TableRow key={`${r.id}:label`} className="hover:bg-transparent">
      <TableCell colSpan={columns.length + 1} className="pt-3 pl-4 font-medium text-ink">
        {r.label}
      </TableCell>
    </TableRow>,
    ...r.lines.map((l) => (
      <TableRow key={`${r.id}:${l.key ?? 'none'}`}>
        <TableCell className="pl-8 text-ink">
          {l.record ? (
            <Link to={`/w/${ws}/o/${l.record.object}/${l.record.id}`} className="hover:underline">
              {l.label}
            </Link>
          ) : (
            l.label
          )}
        </TableCell>
        {cells(l.cells)}
      </TableRow>
    )),
    <TableRow key={`${r.id}:total`} className="border-t border-hairline">
      <TableCell className="pl-4 font-medium text-ink">Total {r.label.toLowerCase()}</TableCell>
      {cells(r.cells, true)}
    </TableRow>,
  ];
}

/** The report as a CSV file: one line per row and account, amounts as exact numbers. */
function download(r: Result): void {
  const quote = (v: string): string => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const out: string[][] = [['', ...r.columns.map((c) => c.label)]];
  for (const row of r.rows) {
    if (row.kind === 'heading') out.push([row.label]);
    else if (row.lines.length === 0) out.push([row.label, ...r.columns.map((c) => row.cells[c.id] ?? '')]);
    else {
      out.push([row.label]);
      for (const l of row.lines) out.push([`  ${l.label}`, ...r.columns.map((c) => l.cells[c.id] ?? '')]);
      out.push([`Total ${row.label.toLowerCase()}`, ...r.columns.map((c) => row.cells[c.id] ?? '')]);
    }
  }
  const blob = new Blob([out.map((line) => line.map(quote).join(',')).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${r.name} ${describe(r.current)}.csv`.replace(/[^\w .-]/g, '');
  a.click();
  URL.revokeObjectURL(a.href);
}
