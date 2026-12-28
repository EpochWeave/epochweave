import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  cn,
  formatDate,
  formatMoney,
  formatNumber,
} from '@ew/ui/components';
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router';
import {
  formatValue,
  num,
  type GroupsResult,
  type Measure,
  type RecordsResult,
  type StatementResult,
  type StatementRow,
} from '../domain/result';
import { Delta } from './figures';

function Cell2({
  children,
  className,
  strong,
  label,
}: {
  children: ReactNode;
  className?: string;
  strong?: boolean;
  /** Its column, shown beside it on a phone. */
  label: string;
}): ReactElement {
  return (
    <TableCell data-label={label} className={cn('whitespace-nowrap pr-4 text-right tabular-nums', strong && 'font-semibold', className)}>
      {children}
    </TableCell>
  );
}

export function GroupsTable({
  result,
  measures,
  compared,
  ws,
  totals,
  title,
}: {
  result: GroupsResult;
  measures: readonly Measure[];
  compared: boolean;
  ws: string;
  totals: boolean;
  title: string;
}): ReactElement {
  const withPrev = compared && result.rows.some((r) => r.previous);
  return (
    <div className="overflow-x-auto rounded-lg border border-hairline">
      <Table aria-label={title} className="cards-on-phone max-sm:[&_td]:pl-4">
        <TableHeader>
          <TableRow className="bg-head-band hover:bg-head-band">
            {result.dimensions.map((d) => (
              <TableHead key={d.id} className="pl-4">
                {d.label}
              </TableHead>
            ))}
            {measures.flatMap((m) => [
              <TableHead key={m.id} className="pr-4 text-right">
                {m.label}
              </TableHead>,
              ...(withPrev
                ? [
                    <TableHead key={`${m.id}:p`} className="pr-4 text-right">
                      Before
                    </TableHead>,
                    <TableHead key={`${m.id}:c`} className="pr-4 text-right">
                      Change
                    </TableHead>,
                  ]
                : []),
            ])}
          </TableRow>
        </TableHeader>
        <TableBody>
          {result.rows.map((r) => (
            <TableRow key={r.keys.join('|')}>
              {r.labels.map((l, i) => (
                <TableCell key={i} data-label={i > 0 ? result.dimensions[i]?.label : undefined} className="pl-4">
                  {i === 0 && r.record ? (
                    <Link
                      to={`/w/${ws}/o/${r.record.object}/${r.record.id}`}
                      className="underline decoration-rule-strong underline-offset-3 hover:decoration-ink"
                    >
                      {l}
                    </Link>
                  ) : (
                    l
                  )}
                </TableCell>
              ))}
              {measures.flatMap((m) => [
                <Cell2 key={m.id} label={m.label}>
                  {formatValue(r.values[m.id], m)}
                </Cell2>,
                ...(withPrev
                  ? [
                      <Cell2 key={`${m.id}:p`} label="Before" className="text-ink-muted">
                        {formatValue(r.previous?.[m.id], m)}
                      </Cell2>,
                      <Cell2 key={`${m.id}:c`} label="Change">
                        <Delta now={r.values[m.id]} before={r.previous?.[m.id]} />
                      </Cell2>,
                    ]
                  : []),
              ])}
            </TableRow>
          ))}
        </TableBody>
        {totals && result.dimensions.length > 0 ? (
          <TableFooter>
            <TableRow>
              {result.dimensions.map((d, i) => (
                <TableCell key={d.id} className="pl-4 font-semibold">
                  {i === 0 ? 'Total' : ''}
                </TableCell>
              ))}
              {measures.flatMap((m) => [
                <Cell2 key={m.id} label={m.label} strong>
                  {formatValue(result.total.values[m.id], m)}
                </Cell2>,
                ...(withPrev
                  ? [
                      <Cell2 key={`${m.id}:p`} label="Before" className="text-ink-muted">
                        {formatValue(result.total.previous?.[m.id], m)}
                      </Cell2>,
                      <Cell2 key={`${m.id}:c`} label="Change">
                        <Delta now={result.total.values[m.id]} before={result.total.previous?.[m.id]} />
                      </Cell2>,
                    ]
                  : []),
              ])}
            </TableRow>
          </TableFooter>
        ) : null}
      </Table>
    </div>
  );
}

export function Pivot({ result, measure, title }: { result: GroupsResult; measure: Measure | undefined; title: string }): ReactElement {
  if (!measure) return <p className="text-sm text-ink-muted">No measure.</p>;
  const rowsK = [...new Map(result.rows.map((r) => [r.keys[0] ?? '', r.labels[0] ?? ''])).entries()];
  const colsK = [...new Map(result.rows.map((r) => [r.keys[1] ?? '', r.labels[1] ?? ''])).entries()].sort((a, b) =>
    a[0].localeCompare(b[0], undefined, { numeric: true }),
  );
  const cell = new Map(result.rows.map((r) => [`${r.keys[0] ?? ''}|${r.keys[1] ?? ''}`, r.values[measure.id] ?? null]));
  const add = (vs: (string | null)[]) => vs.reduce<number>((s, v) => s + num(v), 0);
  const fmt = (n: number) => formatValue(String(n), measure);
  return (
    <div className="overflow-x-auto rounded-lg border border-hairline">
      <Table aria-label={title} className="cards-on-phone max-sm:[&_td]:pl-4">
        <TableHeader>
          <TableRow className="bg-head-band hover:bg-head-band">
            <TableHead className="pl-4">{result.dimensions[0]?.label}</TableHead>
            {colsK.map(([k, l]) => (
              <TableHead key={k} className="pr-4 text-right">
                {l}
              </TableHead>
            ))}
            <TableHead className="pr-4 text-right">Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rowsK.map(([rk, rl]) => (
            <TableRow key={rk}>
              <TableCell className="pl-4">{rl}</TableCell>
              {colsK.map(([ck, cl]) => (
                <Cell2 key={ck} label={cl}>
                  {formatValue(cell.get(`${rk}|${ck}`) ?? null, measure)}
                </Cell2>
              ))}
              <Cell2 strong label="Total">
                {fmt(add(colsK.map(([ck]) => cell.get(`${rk}|${ck}`) ?? null)))}
              </Cell2>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell className="pl-4 font-semibold">Total</TableCell>
            {colsK.map(([ck, cl]) => (
              <Cell2 key={ck} label={cl} strong>
                {fmt(add(rowsK.map(([rk]) => cell.get(`${rk}|${ck}`) ?? null)))}
              </Cell2>
            ))}
            <Cell2 strong label="Total">
              {formatValue(result.total.values[measure.id], measure)}
            </Cell2>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

export function RecordsTable({ result, ws, title }: { result: RecordsResult; ws: string; title: string }): ReactElement {
  const show = (v: unknown, type: string, label: string | undefined): string => {
    if (label !== undefined) return label;
    if (v === null || v === undefined) return '—';
    if (type === 'money' && typeof v === 'object') return formatMoney(v as { amount: string; currency: string });
    if (type === 'date' && typeof v === 'string') return formatDate(v);
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return typeof v === 'string' || typeof v === 'number' ? String(v) : JSON.stringify(v);
  };
  const right = (type: string) => ['money', 'integer', 'decimal'].includes(type);
  return (
    <div className="overflow-x-auto rounded-lg border border-hairline">
      <Table aria-label={title} className="cards-on-phone max-sm:[&_td]:pl-4">
        <TableHeader>
          <TableRow className="bg-head-band hover:bg-head-band">
            {result.columns.map((c) => (
              <TableHead key={c.key} className={cn('pl-4', right(c.type) && 'pr-4 text-right')}>
                {c.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {result.records.length === 0 ? (
            <TableRow>
              <TableCell colSpan={result.columns.length} className="pl-4 text-ink-muted">
                Nothing in this period.
              </TableCell>
            </TableRow>
          ) : null}
          {result.records.map((r) => (
            <TableRow key={r.id}>
              {result.columns.map((c, i) => (
                <TableCell
                  key={c.key}
                  data-label={i > 0 ? c.label : undefined}
                  className={cn('pl-4', right(c.type) && 'pr-4 text-right tabular-nums')}
                >
                  {i === 0 ? (
                    <Link to={`/w/${ws}/o/${result.object}/${r.id}`} className="font-medium hover:underline">
                      {show(r.values[c.key], c.type, r.labels[c.key])}
                    </Link>
                  ) : (
                    show(r.values[c.key], c.type, r.labels[c.key])
                  )}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function Statement({ result, ws, title }: { result: StatementResult; ws: string; title: string }): ReactElement {
  const money = (v: string | null): string =>
    v === null ? '—' : result.currency ? formatMoney({ amount: v, currency: result.currency }) : formatNumber(v);
  const columns = result.columns;
  const cells = (values: Readonly<Record<string, string | null>>, strong = false): ReactElement[] =>
    columns.map((c) => {
      const v = values[c.id] ?? null;
      return (
        <Cell2 key={c.id} label={c.label} strong={strong} className={cn(v === null && 'text-ink-faint')}>
          {money(v)}
        </Cell2>
      );
    });
  const rowsOf = (r: StatementRow): ReactElement[] => {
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
              <Link
                to={`/w/${ws}/o/${l.record.object}/${l.record.id}`}
                className="underline decoration-rule-strong underline-offset-3 hover:decoration-ink"
              >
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
  };
  const empty = result.rows.every((r) => r.kind !== 'section' || (r.lines.length === 0 && Object.values(r.cells).every((v) => v === null)));
  if (empty)
    return <p className="rounded-lg border border-dashed border-rule px-3 py-3 text-sm text-ink-muted">Nothing posted in this period.</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-hairline">
      <Table aria-label={title} className="cards-on-phone max-sm:[&_td]:pl-4">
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
        <TableBody>{result.rows.flatMap(rowsOf)}</TableBody>
      </Table>
    </div>
  );
}
