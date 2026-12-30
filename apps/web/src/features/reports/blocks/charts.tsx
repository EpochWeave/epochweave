import type { ReportBlock } from '@ew/shared/contracts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, cn, formatDate, type ChartConfig } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  Pie,
  PieChart,
  Scatter,
  ScatterChart,
  Text,
  Treemap,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import {
  HEAT,
  chartRows,
  axisValue,
  compactValue,
  formatValue,
  num,
  type GroupsResult,
  type Measure,
  type StatementResult,
} from '../domain/result';
import { type ColourOf, seriesColour, useColour } from './colours';

function configOf(series: readonly { key: string; label: string }[], colourOf: ColourOf): ChartConfig {
  return Object.fromEntries(series.map((s, i) => [s.key, { label: s.label, color: colourOf(s.label, s.key.replace(/^s_/, ''), i) }]));
}

function Legend({ items }: { items: readonly { label: string; color: string }[] }): ReactElement | null {
  if (items.length < 2) return null;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-ink-muted">
      {items.map((it) => (
        <li key={it.label} className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: it.color }} />
          {it.label}
        </li>
      ))}
    </ul>
  );
}

/** Bars that each keep their name; with more, the axis leaves names out where they would run into each other. */
const NAMED = 8;

/** A name under its bar, on two lines when it is long. */
function BarName({
  x = 0,
  y = 0,
  width = 0,
  visibleTicksCount = 1,
  payload,
}: {
  x?: number;
  y?: number;
  width?: number;
  visibleTicksCount?: number;
  payload?: { readonly value: string };
}): ReactElement {
  return (
    <Text x={x} y={y} width={Math.max(24, width / visibleTicksCount - 6)} maxLines={2} textAnchor="middle" verticalAnchor="start">
      {payload?.value ?? ''}
    </Text>
  );
}

export function Cartesian({
  block,
  result,
  measures,
  ws,
  title,
}: {
  block: ReportBlock;
  result: GroupsResult;
  measures: readonly Measure[];
  ws: string;
  title: string;
}): ReactElement {
  const navigate = useNavigate();
  const colourOf = useColour();
  const { data, series } = chartRows(result, measures);
  // Measures as series take the palette's colours; a second dimension's values may have their own.
  const config = configOf(series, result.dimensions.length === 2 ? colourOf : (_l, _k, i) => seriesColour(i));
  const first = measures[0];
  const stacked = block.kind === 'stackedBar' || block.options?.stacked === true;
  const horizontal = block.options?.horizontal === true;
  const lines = new Set(block.options?.lines ?? []);
  const open = (i: number): void => {
    const rec = result.rows[i]?.record;
    if (rec) void navigate(`/w/${ws}/o/${rec.object}/${rec.id}`);
  };
  const tooltip = (
    <ChartTooltip
      content={
        <ChartTooltipContent
          formatter={(value, name) => {
            const s = series.find((x) => x.key === name);
            return (
              <span className="flex w-full justify-between gap-3">
                <span className="text-ink-muted">{s?.label ?? String(name)}</span>
                <span className="font-medium tabular-nums">{formatValue(String(value), s?.measure)}</span>
              </span>
            );
          }}
        />
      }
    />
  );
  const xAxis = horizontal ? (
    <YAxis dataKey="label" type="category" width={130} tickLine={false} axisLine={false} tickMargin={6} />
  ) : (
    <XAxis
      dataKey="label"
      tickLine={false}
      axisLine={false}
      tickMargin={8}
      minTickGap={12}
      {...(data.length <= NAMED && ['bar', 'stackedBar', 'combo'].includes(block.kind)
        ? { interval: 0, height: 42, tick: <BarName /> }
        : {})}
    />
  );
  const yAxis = horizontal ? (
    <XAxis type="number" tickLine={false} axisLine={false} tickFormatter={(v: number) => axisValue(String(v), first)} />
  ) : (
    <YAxis
      width={56}
      tickLine={false}
      axisLine={false}
      tickFormatter={(v: number) => (block.options?.percent === true ? `${String(Math.round(v * 100))}%` : axisValue(String(v), first))}
    />
  );
  const legend = <Legend items={series.map((s) => ({ label: s.label, color: config[s.key]?.color ?? '' }))} />;
  const common = { data, accessibilityLayer: true, margin: { left: 4, right: 8, top: 8, bottom: 0 } };
  let chart: ReactElement;
  if (block.kind === 'line')
    chart = (
      <LineChart {...common}>
        <CartesianGrid vertical={false} />
        {xAxis}
        {yAxis}
        {tooltip}
        {series.map((s) => (
          <Line key={s.key} dataKey={s.key} type="linear" stroke={`var(--color-${s.key})`} strokeWidth={2.2} dot={false} />
        ))}
      </LineChart>
    );
  else if (block.kind === 'area')
    chart = (
      <AreaChart {...common}>
        <CartesianGrid vertical={false} />
        {xAxis}
        {yAxis}
        {tooltip}
        {series.map((s) => (
          <Area
            key={s.key}
            dataKey={s.key}
            type="linear"
            stroke={`var(--color-${s.key})`}
            fill={`var(--color-${s.key})`}
            fillOpacity={0.12}
            strokeWidth={2.2}
            {...(stacked ? { stackId: 'a' } : {})}
          />
        ))}
      </AreaChart>
    );
  else if (block.kind === 'combo')
    chart = (
      <ComposedChart {...common}>
        <CartesianGrid vertical={false} />
        {xAxis}
        {yAxis}
        {lines.size > 0 ? (
          <YAxis
            yAxisId="right"
            orientation="right"
            width={48}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v: number) => axisValue(String(v), series.find((s) => lines.has(s.key))?.measure)}
          />
        ) : null}
        {tooltip}
        {series.map((s) =>
          lines.has(s.key) ? (
            <Line
              key={s.key}
              yAxisId="right"
              dataKey={s.key}
              type="linear"
              stroke={`var(--color-${s.key})`}
              strokeWidth={2.2}
              dot={false}
            />
          ) : (
            <Bar
              key={s.key}
              dataKey={s.key}
              fill={`var(--color-${s.key})`}
              radius={4}
              onClick={(_d, i) => {
                open(i);
              }}
            />
          ),
        )}
      </ComposedChart>
    );
  else
    chart = (
      <BarChart
        {...common}
        layout={horizontal ? 'vertical' : 'horizontal'}
        {...(block.options?.percent === true ? { stackOffset: 'expand' as const } : {})}
      >
        <CartesianGrid vertical={horizontal} horizontal={!horizontal} />
        {xAxis}
        {yAxis}
        {tooltip}
        {series.map((s, i) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            fill={`var(--color-${s.key})`}
            maxBarSize={horizontal ? 26 : 48}
            radius={stacked ? (i === series.length - 1 ? [4, 4, 0, 0] : 0) : 4}
            className={result.rows.some((r) => r.record) ? 'cursor-pointer' : undefined}
            onClick={(_d, idx) => {
              open(idx);
            }}
            {...(stacked || block.options?.percent === true ? { stackId: 'a' } : {})}
          />
        ))}
      </BarChart>
    );
  return (
    <div className="flex flex-col gap-2">
      {legend}
      <ChartContainer
        config={config}
        className="aspect-auto w-full"
        style={{ height: horizontal ? Math.max(120, data.length * 38 + 36) : 240 }}
        aria-label={title}
        role="img"
      >
        {chart}
      </ChartContainer>
    </div>
  );
}

export function Donut({
  result,
  measure,
  ws,
  title,
}: {
  result: GroupsResult;
  measure: Measure | undefined;
  ws: string;
  title: string;
}): ReactElement {
  const colourOf = useColour();
  if (!measure) return <p className="text-sm text-ink-muted">No measure.</p>;
  const rows = result.rows.filter((r) => num(r.values[measure.id]) > 0);
  const total = rows.reduce((s, r) => s + num(r.values[measure.id]), 0);
  const data = rows.map((r, i) => ({
    name: r.labels[0] ?? '',
    value: num(r.values[measure.id]),
    fill: colourOf(r.labels[0] ?? '', r.keys[0] ?? null, i),
  }));
  const config: ChartConfig = Object.fromEntries(data.map((d, i) => [`slice${String(i)}`, { label: d.name, color: d.fill }]));
  return (
    <div className="flex flex-wrap items-center gap-5">
      <ChartContainer config={config} className="aspect-square h-[150px] w-[150px] shrink-0" role="img" aria-label={title}>
        <PieChart>
          <ChartTooltip
            content={
              <ChartTooltipContent
                hideLabel
                formatter={(v, n) => (
                  <span className="flex w-full justify-between gap-3">
                    <span className="text-ink-muted">{String(n)}</span>
                    <span className="font-medium tabular-nums">{formatValue(String(v), measure)}</span>
                  </span>
                )}
              />
            }
          />
          <Pie data={data} dataKey="value" nameKey="name" innerRadius={44} outerRadius={70} strokeWidth={2} />
        </PieChart>
      </ChartContainer>
      <ul className="flex min-w-[140px] flex-1 flex-col gap-2 text-[13px]">
        {rows.map((r, i) => (
          <li key={r.keys.join('|')} className="flex items-center gap-2">
            <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: data[i]?.fill }} />
            <span className="min-w-0 flex-1 truncate">
              {r.record ? (
                <Link to={`/w/${ws}/o/${r.record.object}/${r.record.id}`} className="hover:underline">
                  {r.labels[0]}
                </Link>
              ) : (
                r.labels[0]
              )}
            </span>
            <b className="font-semibold tabular-nums">{share(num(r.values[measure.id]), total)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A share of a whole as people read it: whole percentages, and under 1% for a sliver. */
function share(part: number, whole: number): string {
  if (whole <= 0) return '—';
  const p = (part / whole) * 100;
  if (p > 0 && p < 1) return '<1%';
  return `${String(Math.round(p))}%`;
}

export function TreemapBlock({
  result,
  measure,
  title,
}: {
  result: GroupsResult;
  measure: Measure | undefined;
  title: string;
}): ReactElement {
  const colourOf = useColour();
  if (!measure) return <p className="text-sm text-ink-muted">No measure.</p>;
  const data = result.rows
    .filter((r) => num(r.values[measure.id]) > 0)
    .map((r, i) => ({
      name: r.labels[0] ?? '',
      size: num(r.values[measure.id]),
      fill: colourOf(r.labels[0] ?? '', r.keys[0] ?? null, i),
      text: formatValue(r.values[measure.id], measure, true),
    }));
  return (
    <ChartContainer config={{}} className="aspect-auto h-[220px] w-full" role="img" aria-label={title}>
      <Treemap
        data={data}
        dataKey="size"
        nameKey="name"
        stroke="var(--ew-surface)"
        content={(props: {
          x?: number;
          y?: number;
          width?: number;
          height?: number;
          name?: string;
          fill?: string;
          text?: string;
          index?: number;
        }) => {
          const { x = 0, y = 0, width = 0, height = 0, name = '', index = 0 } = props;
          const fill = data[index]?.fill ?? 'var(--ew-chart1)';
          return (
            <g>
              <rect x={x} y={y} width={width} height={height} rx={4} fill={fill} stroke="var(--ew-surface)" strokeWidth={2} />
              {width > 60 && height > 30 ? (
                <text x={x + 8} y={y + 18} fontSize={12} fill={index === 0 ? '#fff' : 'var(--ew-ink)'}>
                  {name}
                </text>
              ) : null}
            </g>
          );
        }}
      />
    </ChartContainer>
  );
}

export function Funnel({ result, measures, title }: { result: GroupsResult; measures: readonly Measure[]; title: string }): ReactElement {
  const m = measures[0];
  const steps =
    result.dimensions.length === 0
      ? measures.map((x) => ({ label: x.label, value: result.total.values[x.id] ?? null, measure: x }))
      : result.rows.map((r) => ({ label: r.labels[0] ?? '', value: r.values[m?.id ?? ''] ?? null, measure: m }));
  const top = Math.max(1, ...steps.map((s) => num(s.value)));
  return (
    <div
      role="img"
      aria-label={`${title}: ${steps.map((s) => `${s.label} ${formatValue(s.value, s.measure)}`).join(', ')}`}
      className="flex flex-col items-center gap-1.5"
    >
      {steps.map((s, i) => {
        const prev = i > 0 ? num(steps[i - 1]?.value) : undefined;
        const rate = prev ? Math.round((num(s.value) / prev) * 100) : undefined;
        const dark = i < 2;
        return (
          <div
            key={s.label}
            className={cn('flex h-[34px] items-center justify-between rounded-[7px] px-3 text-[13px]', dark ? 'text-white' : 'text-ink')}
            style={{
              width: `${String(Math.max(30, (num(s.value) / top) * 100))}%`,
              background: [
                'var(--ew-chart1)',
                'var(--ew-neutral-ink)',
                'var(--ew-chart2)',
                'var(--ew-heat2)',
                'var(--ew-heat1)',
                'var(--ew-chart5)',
              ][i],
            }}
          >
            <span className="truncate">
              {s.label}
              {rate !== undefined ? ` · ${String(rate)}%` : ''}
            </span>
            <b className="tabular-nums">{formatValue(s.value, s.measure, true)}</b>
          </div>
        );
      })}
    </div>
  );
}

function shade(v: number, max: number): string {
  if (v <= 0 || max <= 0) return HEAT[0] ?? '';
  return HEAT[Math.min(5, Math.max(1, Math.ceil((v / max) * 5)))] ?? '';
}

export function Heatmap({ result, measure, title }: { result: GroupsResult; measure: Measure | undefined; title: string }): ReactElement {
  if (!measure) return <p className="text-sm text-ink-muted">No measure.</p>;
  const order = (i: number) => {
    const seen = new Map<string, string>();
    for (const r of result.rows) if (!seen.has(r.keys[i] ?? '')) seen.set(r.keys[i] ?? '', r.labels[i] ?? '');
    const b = result.dimensions[i]?.bucket;
    // Weekdays and hours show every value, in order.
    if (b === 'weekday')
      return ['1', '2', '3', '4', '5', '6', '7'].map(
        (k) => [k, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][Number(k) - 1] ?? k] as const,
      );
    if (b === 'hour') {
      const hours = [...seen.keys()].map(Number);
      const lo = Math.min(...hours, 8);
      const hi = Math.max(...hours, 18);
      return Array.from({ length: hi - lo + 1 }, (_, j) => [String(lo + j), String(lo + j).padStart(2, '0')] as const);
    }
    return [...seen.entries()].sort((a, b2) => a[0].localeCompare(b2[0], undefined, { numeric: true }));
  };
  const rows = order(0);
  const cols = order(1);
  const value = new Map(result.rows.map((r) => [`${r.keys[0] ?? ''}|${r.keys[1] ?? ''}`, num(r.values[measure.id])]));
  const max = Math.max(0, ...value.values());
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-end gap-1 text-[11.5px] text-ink-muted">
        Fewer
        {HEAT.slice(1).map((c) => (
          <span key={c} className="size-3 rounded-[3px]" style={{ background: c }} />
        ))}
        More
      </div>
      <div
        role="img"
        aria-label={title}
        className="grid gap-1"
        style={{ gridTemplateColumns: `40px repeat(${String(cols.length)}, minmax(0, 1fr))` }}
      >
        {rows.map(([rk, rl]) => [
          <span key={`l${rk}`} className="self-center text-[11.5px] text-ink-muted">
            {rl}
          </span>,
          ...cols.map(([ck, cl]) => {
            const v = value.get(`${rk}|${ck}`) ?? 0;
            return (
              <span
                key={`${rk}|${ck}`}
                title={`${rl} ${cl}: ${formatValue(String(v), measure)}`}
                className="h-[22px] rounded-[4px]"
                style={{ background: shade(v, max) }}
              />
            );
          }),
        ])}
        <span />
        {cols.map(([ck, cl]) => (
          <span key={`c${ck}`} className="truncate text-center text-[11px] text-ink-muted">
            {cl}
          </span>
        ))}
      </div>
    </div>
  );
}

export function Calendar({ result, measure, title }: { result: GroupsResult; measure: Measure | undefined; title: string }): ReactElement {
  if (!measure) return <p className="text-sm text-ink-muted">No measure.</p>;
  const days = result.rows.filter((r) => r.keys[0] !== null).map((r) => ({ day: r.keys[0] ?? '', v: num(r.values[measure.id]) }));
  const max = Math.max(0, ...days.map((d) => d.v));
  const first = days[0]?.day;
  // Columns are weeks (Monday first), rows are weekdays.
  const offset = first ? (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7 : 0;
  const cells = [...Array.from({ length: offset }, () => undefined), ...days];
  const weeks = Math.ceil(cells.length / 7);
  return (
    <div role="img" aria-label={title} className="overflow-x-auto">
      <div
        className="grid w-max gap-[3px]"
        style={{ gridTemplateRows: 'repeat(7, 13px)', gridAutoFlow: 'column', gridAutoColumns: '13px' }}
      >
        {cells.map((c, i) =>
          c ? (
            <span
              key={c.day}
              title={`${formatDate(c.day)}: ${formatValue(String(c.v), measure)}`}
              className="rounded-[3px]"
              style={{ background: shade(c.v, max) }}
            />
          ) : (
            <span key={`pad${String(i)}`} />
          ),
        )}
      </div>
      <p className="mt-1.5 text-[11.5px] text-ink-muted">
        {weeks} weeks · {formatValue(result.total.values[measure.id], measure)} in all
      </p>
    </div>
  );
}

export function ScatterBlock({
  result,
  measures,
  title,
}: {
  result: GroupsResult;
  measures: readonly Measure[];
  title: string;
}): ReactElement {
  const [mx, my, ms] = measures;
  if (!mx || !my) return <p className="text-sm text-ink-muted">A scatter needs two measures.</p>;
  const data = result.rows.map((r) => ({
    name: r.labels[0] ?? '',
    x: num(r.values[mx.id]),
    y: num(r.values[my.id]),
    z: ms ? num(r.values[ms.id]) : 1,
  }));
  return (
    <ChartContainer
      config={{ points: { label: title, color: 'var(--ew-chart1)' } }}
      className="aspect-auto h-[240px] w-full"
      role="img"
      aria-label={title}
    >
      <ScatterChart margin={{ left: 4, right: 8, top: 8 }}>
        <CartesianGrid />
        <XAxis
          type="number"
          dataKey="x"
          name={mx.label}
          tickLine={false}
          axisLine={false}
          tickFormatter={(v: number) => axisValue(String(v), mx)}
        />
        <YAxis
          type="number"
          dataKey="y"
          name={my.label}
          width={56}
          tickLine={false}
          axisLine={false}
          tickFormatter={(v: number) => axisValue(String(v), my)}
        />
        {ms ? <ZAxis type="number" dataKey="z" range={[40, 400]} name={ms.label} /> : null}
        <ChartTooltip content={<ChartTooltipContent labelKey="name" />} />
        <Scatter data={data} fill="var(--color-points)" fillOpacity={0.75} />
      </ScatterChart>
    </ChartContainer>
  );
}

/** Steps from a statement's rows or a dataset's measures; a total step shows the running total. */
export function Waterfall({
  block,
  statement,
  groups,
}: {
  block: ReportBlock;
  statement?: StatementResult;
  groups?: GroupsResult;
}): ReactElement {
  const steps = block.options?.steps ?? [];
  const col = statement?.columns[0]?.id ?? '';
  const valueOf = (s: (typeof steps)[number]): number => {
    if (statement) return num(statement.rows.find((r) => r.id === s.row)?.cells[col]);
    return num(groups?.total.values[s.measure ?? '']);
  };
  const measure: Pick<Measure, 'format' | 'currency'> = statement
    ? { format: 'money', currency: statement.currency }
    : (groups?.measures.find((m) => m.id === steps[0]?.measure) ?? { format: 'number', currency: null });
  const bars = steps.reduce<{ label: string; start: number; end: number; total: boolean; run: number }[]>((acc, s) => {
    const run = acc.at(-1)?.run ?? 0;
    if (s.total === true) return [...acc, { label: s.label, start: 0, end: run, total: true, run }];
    const next = run + valueOf(s) * (s.sign ?? 1);
    return [...acc, { label: s.label, start: run, end: next, total: false, run: next }];
  }, []);
  const top = Math.max(1, ...bars.map((b) => Math.max(b.start, b.end)));
  const bottom = Math.min(0, ...bars.map((b) => Math.min(b.start, b.end)));
  const span = top - bottom || 1;
  const H = 180;
  const y = (v: number) => ((top - v) / span) * H;
  return (
    <div className="flex flex-col gap-1.5">
      <div
        role="img"
        aria-label={bars.map((b) => `${b.label} ${compactValue(String(b.end - b.start), measure)}`).join(', ')}
        className="grid items-start border-b border-rule"
        style={{ gridTemplateColumns: `repeat(${String(bars.length)}, minmax(0, 1fr))`, gap: 8, height: H + 22 }}
      >
        {bars.map((b, i) => {
          const hi = Math.max(b.start, b.end);
          const lo = Math.min(b.start, b.end);
          const down = b.end < b.start;
          return (
            <div key={b.label} className="flex flex-col" style={{ height: H + 22 }}>
              <span
                className={cn(
                  'truncate text-center text-[11.5px] tabular-nums',
                  b.total ? 'font-semibold' : down ? 'text-attention' : 'text-settled',
                )}
                style={{ marginTop: y(hi) }}
              >
                {b.total
                  ? axisValue(String(b.end), measure)
                  : hi - lo === 0
                    ? '0'
                    : `${down ? '−' : '+'}${axisValue(String(hi - lo), measure)}`}
              </span>
              <span
                className="mt-1 rounded-[4px]"
                style={{
                  height: Math.max(3, y(lo) - y(hi)),
                  background:
                    hi - lo === 0 && !b.total
                      ? 'var(--ew-rule-strong)'
                      : b.total || (i === 0 && b.start === 0)
                        ? b.end >= 0
                          ? 'var(--ew-chart1)'
                          : 'var(--ew-refused)'
                        : down
                          ? 'var(--ew-chart2)'
                          : 'var(--ew-dot-settled)',
                }}
              />
            </div>
          );
        })}
      </div>
      <div
        aria-hidden
        className="grid text-center text-[11.5px] leading-tight text-ink-muted"
        style={{ gridTemplateColumns: `repeat(${String(bars.length)}, minmax(0, 1fr))`, gap: 8 }}
      >
        {bars.map((b) => (
          <span key={b.label} title={b.label} className="min-w-0 truncate">
            {b.label}
          </span>
        ))}
      </div>
    </div>
  );
}
