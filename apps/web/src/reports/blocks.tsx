import type { ReportBlock } from '@ew/shared/contracts';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  ToggleGroup,
  ToggleGroupItem,
  cn,
  formatDate,
  formatMoney,
  formatNumber,
  type ChartConfig,
} from '@ew/ui/components';
import { ChartLine, Table2 } from 'lucide-react';
import { createContext, useContext, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { useColourMode } from '../app/appearance';
import { useWorkspace } from '../app/workspace';
import { heatSteps, namedColour } from './palette';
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
  Treemap,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import {
  HEAT,
  KIND_LABEL,
  SERIES,
  blockMeasures,
  change,
  chartRows,
  axisValue,
  compactValue,
  formatValue,
  nothingToShow,
  num,
  type DatasetResult,
  type GroupsResult,
  type Measure,
  type RecordsResult,
  type StatementResult,
  type StatementRow,
} from './result';

const CHART_KINDS = new Set<ReportBlock['kind']>([
  'line',
  'area',
  'bar',
  'stackedBar',
  'combo',
  'donut',
  'treemap',
  'funnel',
  'heatmap',
  'calendar',
  'scatter',
  'waterfall',
]);

/** One block of a report: its frame (title, chart or table), and the visual its kind draws. */
/**
 * The colour of a series or a category: a pinned value's colour, a choice's own colour (so "Paid"
 * looks the same everywhere), else the palette's colours in order.
 */
type ColourOf = (label: string, key: string | null, i: number) => string;
const seriesColour = (i: number): string => SERIES[i % SERIES.length] ?? 'var(--ew-chart1)';
const ColourContext = createContext<ColourOf>((_l, _k, i) => seriesColour(i));
const useColour = (): ColourOf => useContext(ColourContext);

/** Block colours as variables: series in order, or the low, (middle) and high of a heat scale. */
function blockVars(block: ReportBlock): CSSProperties | undefined {
  const c = block.colors;
  if (!c || c.length === 0) return undefined;
  if (block.kind === 'heatmap' || block.kind === 'calendar') {
    const lo = c[0] ?? '#ffffff';
    const hi = c[c.length - 1] ?? lo;
    return Object.fromEntries(heatSteps([lo, hi]).map((x, i) => [`--ew-heat${String(i + 1)}`, x]));
  }
  return Object.fromEntries(c.map((x, i) => [`--ew-chart${String(i + 1)}`, x]));
}

export function ReportBlockView({
  block,
  data,
  ws,
  compared,
  editing = false,
}: {
  block: ReportBlock;
  data: DatasetResult | undefined;
  ws: string;
  compared: boolean;
  editing?: boolean;
}): ReactElement {
  const [asTable, setAsTable] = useState(false);
  const title =
    block.title ??
    (data?.kind === 'groups'
      ? blockMeasures(block, data)
          .map((m) => m.label)
          .join(' and ')
      : KIND_LABEL[block.kind]);
  const canTable = CHART_KINDS.has(block.kind) && data?.kind === 'groups';
  const bare = block.kind === 'kpi' || block.kind === 'gauge' || block.kind === 'progress';
  const { settings } = useWorkspace();
  const mode = useColourMode();
  const pins = settings.branding.pins;
  // Categories are the first dimension's values; with two dimensions the series are the second's.
  const dims = data?.kind === 'groups' ? data.dimensions : [];
  const own = (data?.kind === 'groups' && dims.length === 2 ? dims[1] : dims[0])?.colors ?? {};
  const colourOf: ColourOf = (label, key, i) =>
    pins[label] ?? (block.colors === undefined ? namedColour(key !== null ? own[key] : undefined, mode) : undefined) ?? seriesColour(i);
  return (
    <ColourContext.Provider value={colourOf}>
      <section
        aria-label={title}
        data-block={block.id}
        style={blockVars(block)}
        className={cn(
          'flex h-full min-w-0 flex-col gap-2.5 rounded-xl border border-hairline bg-surface px-4 py-3.5 break-inside-avoid',
          bare && 'gap-1.5',
        )}
      >
        {!bare || block.title !== undefined ? (
          <div className="flex items-center gap-2">
            <h2 className={cn('flex-1 font-semibold', bare ? 'text-[13px] font-normal text-ink-muted' : 'text-[15px] text-ink')}>
              {title}
            </h2>
            {canTable && !editing ? (
              <ToggleGroup
                type="single"
                size="sm"
                variant="outline"
                value={asTable ? 'table' : 'chart'}
                onValueChange={(v) => {
                  if (v) setAsTable(v === 'table');
                }}
                aria-label="Show as"
                className="print:hidden"
              >
                <ToggleGroupItem value="chart" aria-label="Chart">
                  <ChartLine aria-hidden />
                </ToggleGroupItem>
                <ToggleGroupItem value="table" aria-label="Table">
                  <Table2 aria-hidden />
                </ToggleGroupItem>
              </ToggleGroup>
            ) : null}
          </div>
        ) : null}
        {block.description !== undefined ? <p className="-mt-1 text-[13px] text-ink-muted">{block.description}</p> : null}
        <BlockBody block={block} data={data} ws={ws} compared={compared} asTable={asTable} title={title} />
      </section>
    </ColourContext.Provider>
  );
}

function BlockBody({
  block,
  data,
  ws,
  compared,
  asTable,
  title,
}: {
  block: ReportBlock;
  data: DatasetResult | undefined;
  ws: string;
  compared: boolean;
  asTable: boolean;
  title: string;
}): ReactElement {
  if (block.kind === 'text') return <p className="whitespace-pre-line text-sm text-ink">{block.options?.text ?? ''}</p>;
  if (!data) return <p className="text-sm text-ink-muted">No data.</p>;
  if (data.kind === 'statement') {
    if (block.kind === 'waterfall') return <Waterfall block={block} statement={data} />;
    return <Statement result={data} ws={ws} title={title} />;
  }
  if (data.kind === 'records') return <RecordsTable result={data} ws={ws} title={title} />;
  const measures = blockMeasures(block, data);
  if (CHART_KINDS.has(block.kind) && block.kind !== 'waterfall' && !asTable && nothingToShow(data, measures))
    return (
      <p className="rounded-lg border border-dashed border-rule px-3 py-6 text-center text-sm text-ink-muted">Nothing in this period.</p>
    );
  if (asTable || block.kind === 'table')
    return (
      <GroupsTable
        result={data}
        measures={block.kind === 'table' && (block.measures ?? []).length === 0 ? data.measures : measures}
        compared={compared}
        ws={ws}
        totals={block.kind !== 'table' || block.options?.totals !== false}
        title={title}
      />
    );
  switch (block.kind) {
    case 'kpi':
      return <Kpi block={block} result={data} measure={measures[0]} />;
    case 'gauge':
    case 'progress':
      return <Target block={block} result={data} measure={measures[0]} />;
    case 'line':
    case 'area':
    case 'bar':
    case 'stackedBar':
    case 'combo':
      return <Cartesian block={block} result={data} measures={measures} ws={ws} title={title} />;
    case 'donut':
      return <Donut result={data} measure={measures[0]} ws={ws} title={title} />;
    case 'treemap':
      return <TreemapBlock result={data} measure={measures[0]} title={title} />;
    case 'funnel':
      return <Funnel result={data} measures={measures} title={title} />;
    case 'heatmap':
      return <Heatmap result={data} measure={measures[0]} title={title} />;
    case 'calendar':
      return <Calendar result={data} measure={measures[0]} title={title} />;
    case 'scatter':
      return <ScatterBlock result={data} measures={measures} title={title} />;
    case 'waterfall':
      return <Waterfall block={block} groups={data} />;
    case 'pivot':
      return <Pivot result={data} measure={measures[0]} title={title} />;
    default:
      return <GroupsTable result={data} measures={measures} compared={compared} ws={ws} totals title={title} />;
  }
}

// ------------------------------------------------------------------------------------ figures

function Delta({
  now,
  before,
  lowerIsBetter,
}: {
  now: string | null | undefined;
  before: string | null | undefined;
  lowerIsBetter?: boolean;
}): ReactElement | null {
  const c = change(now, before);
  if (c === undefined) return null;
  const up = c > 0;
  const good = c === 0 ? undefined : up !== (lowerIsBetter === true);
  return (
    <span
      className={cn(
        'font-medium',
        good === true && 'text-settled',
        good === false && 'text-attention',
        good === undefined && 'text-ink-muted',
      )}
    >
      {c === 0 ? '±' : up ? '▲' : '▼'} {formatNumber(Math.abs(c * 100).toFixed(1))}%
    </span>
  );
}

function Spark({ points, color = 'var(--ew-chart1)' }: { points: readonly number[]; color?: string }): ReactElement | null {
  if (points.length < 2) return null;
  const max = Math.max(...points);
  const min = Math.min(...points);
  const span = max - min || 1;
  const d = points.map((p, i) => `${((i / (points.length - 1)) * 120).toFixed(1)},${(28 - ((p - min) / span) * 24).toFixed(1)}`).join(' ');
  return (
    <svg aria-hidden width="96" height="30" viewBox="0 0 120 32" preserveAspectRatio="none" className="shrink-0">
      <polyline points={d} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Kpi({ block, result, measure }: { block: ReportBlock; result: GroupsResult; measure: Measure | undefined }): ReactElement {
  if (!measure) return <p className="text-sm text-ink-muted">No measure.</p>;
  const now = result.total.values[measure.id] ?? null;
  const before = result.total.previous?.[measure.id];
  const points = block.options?.trend === true ? result.rows.map((r) => num(r.values[measure.id])) : [];
  const target = targetOf(block, result);
  const note =
    block.options?.compare !== false && before !== undefined && (before === null || num(before) === 0) ? (
      <span className="text-ink-muted">Nothing in the period compared</span>
    ) : block.options?.compare !== false && before !== undefined ? (
      <span>
        <Delta
          now={now}
          before={before}
          {...(block.options?.lowerIsBetter !== undefined ? { lowerIsBetter: block.options.lowerIsBetter } : {})}
        />{' '}
        <span className="text-ink-muted">vs {compactValue(before ?? '0', measure)}</span>
      </span>
    ) : target !== undefined ? (
      <span className="text-ink-muted">
        {Math.round((num(now) / (target || 1)) * 100)}% of {compactValue(String(target), measure)}
      </span>
    ) : null;
  // Label, value, then a footer at the bottom: in a row of KPIs every value sits on the same line.
  return (
    <div className="flex flex-1 flex-col gap-1">
      {block.title === undefined ? <span className="text-[13px] text-ink-muted">{measure.label}</span> : null}
      <span className="text-2xl leading-tight font-semibold tracking-tight tabular-nums" title={formatValue(now, measure)}>
        {compactValue(now ?? '0', measure)}
      </span>
      {note !== null || points.length > 1 ? (
        <div className="mt-auto flex min-h-6 items-end justify-between gap-3 pt-1 text-[12.5px]">
          {note ?? <span />}
          <Spark points={points} />
        </div>
      ) : null}
    </div>
  );
}

function targetOf(block: ReportBlock, result: GroupsResult): number | undefined {
  const t = block.options?.target;
  if (t === undefined) return undefined;
  if (typeof t === 'number') return t;
  return num(result.total.values[t]);
}

function Target({ block, result, measure }: { block: ReportBlock; result: GroupsResult; measure: Measure | undefined }): ReactElement {
  if (!measure) return <p className="text-sm text-ink-muted">No measure.</p>;
  const now = result.total.values[measure.id] ?? null;
  const target = targetOf(block, result) ?? 0;
  const share = target > 0 ? Math.max(0, Math.min(1, num(now) / target)) : 0;
  const pct = Math.round(share * 100);
  if (block.kind === 'progress')
    return (
      <div className="flex flex-col gap-2">
        {block.title === undefined ? <span className="text-[13px] text-ink-muted">{measure.label}</span> : null}
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-2xl font-semibold tabular-nums">{pct}%</span>
          <span className="text-[12.5px] text-ink-muted">
            {compactValue(now ?? '0', measure)} of {compactValue(String(target), measure)}
          </span>
        </div>
        <div
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={measure.label}
          className="h-1.5 rounded-full bg-hairline"
        >
          <div className="h-1.5 rounded-full bg-chart-2" style={{ width: `${String(pct)}%` }} />
        </div>
      </div>
    );
  // A half circle: 0 on the left, the target on the right.
  const angle = Math.PI * (1 - share);
  const x = 50 + 42 * Math.cos(angle);
  const y = 52 - 42 * Math.sin(angle);
  return (
    <div className="flex items-center gap-3.5">
      <svg
        role="img"
        aria-label={`${measure.label}: ${String(pct)}% of the target`}
        width="96"
        height="56"
        viewBox="0 0 100 58"
        className="shrink-0"
      >
        <path d="M8 52a42 42 0 0 1 84 0" fill="none" stroke="var(--ew-hairline)" strokeWidth="10" strokeLinecap="round" />
        {share > 0 ? (
          <path
            d={`M8 52A42 42 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)}`}
            fill="none"
            stroke="var(--ew-chart1)"
            strokeWidth="10"
            strokeLinecap="round"
          />
        ) : null}
      </svg>
      <span className="flex flex-col gap-0.5">
        {block.title === undefined ? <span className="text-[13px] text-ink-muted">{measure.label}</span> : null}
        <span className="text-[22px] font-semibold tabular-nums">{pct}%</span>
        <span className="text-[12.5px] text-ink-muted">
          {compactValue(now ?? '0', measure)} of {compactValue(String(target), measure)}
        </span>
      </span>
    </div>
  );
}

// ------------------------------------------------------------------------------------ charts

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

function Cartesian({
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
    <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={12} />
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

function Donut({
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

function TreemapBlock({ result, measure, title }: { result: GroupsResult; measure: Measure | undefined; title: string }): ReactElement {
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

function Funnel({ result, measures, title }: { result: GroupsResult; measures: readonly Measure[]; title: string }): ReactElement {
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

function Heatmap({ result, measure, title }: { result: GroupsResult; measure: Measure | undefined; title: string }): ReactElement {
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

function Calendar({ result, measure, title }: { result: GroupsResult; measure: Measure | undefined; title: string }): ReactElement {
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

function ScatterBlock({ result, measures, title }: { result: GroupsResult; measures: readonly Measure[]; title: string }): ReactElement {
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
function Waterfall({ block, statement, groups }: { block: ReportBlock; statement?: StatementResult; groups?: GroupsResult }): ReactElement {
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

// ------------------------------------------------------------------------------------ tables

function Cell2({ children, className, strong }: { children: ReactNode; className?: string; strong?: boolean }): ReactElement {
  return (
    <TableCell className={cn('whitespace-nowrap pr-4 text-right tabular-nums', strong && 'font-semibold', className)}>{children}</TableCell>
  );
}

function GroupsTable({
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
      <Table aria-label={title}>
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
                <TableCell key={i} className="pl-4">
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
                <Cell2 key={m.id}>{formatValue(r.values[m.id], m)}</Cell2>,
                ...(withPrev
                  ? [
                      <Cell2 key={`${m.id}:p`} className="text-ink-muted">
                        {formatValue(r.previous?.[m.id], m)}
                      </Cell2>,
                      <Cell2 key={`${m.id}:c`}>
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
                <Cell2 key={m.id} strong>
                  {formatValue(result.total.values[m.id], m)}
                </Cell2>,
                ...(withPrev
                  ? [
                      <Cell2 key={`${m.id}:p`} className="text-ink-muted">
                        {formatValue(result.total.previous?.[m.id], m)}
                      </Cell2>,
                      <Cell2 key={`${m.id}:c`}>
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

function Pivot({ result, measure, title }: { result: GroupsResult; measure: Measure | undefined; title: string }): ReactElement {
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
      <Table aria-label={title}>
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
              {colsK.map(([ck]) => (
                <Cell2 key={ck}>{formatValue(cell.get(`${rk}|${ck}`) ?? null, measure)}</Cell2>
              ))}
              <Cell2 strong>{fmt(add(colsK.map(([ck]) => cell.get(`${rk}|${ck}`) ?? null)))}</Cell2>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell className="pl-4 font-semibold">Total</TableCell>
            {colsK.map(([ck]) => (
              <Cell2 key={ck} strong>
                {fmt(add(rowsK.map(([rk]) => cell.get(`${rk}|${ck}`) ?? null)))}
              </Cell2>
            ))}
            <Cell2 strong>{formatValue(result.total.values[measure.id], measure)}</Cell2>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

function RecordsTable({ result, ws, title }: { result: RecordsResult; ws: string; title: string }): ReactElement {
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
      <Table aria-label={title}>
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
                <TableCell key={c.key} className={cn('pl-4', right(c.type) && 'pr-4 text-right tabular-nums')}>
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

function Statement({ result, ws, title }: { result: StatementResult; ws: string; title: string }): ReactElement {
  const money = (v: string | null): string =>
    v === null ? '—' : result.currency ? formatMoney({ amount: v, currency: result.currency }) : formatNumber(v);
  const columns = result.columns;
  const cells = (values: Readonly<Record<string, string | null>>, strong = false): ReactElement[] =>
    columns.map((c) => {
      const v = values[c.id] ?? null;
      return (
        <Cell2 key={c.id} strong={strong} className={cn(v === null && 'text-ink-faint')}>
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
      <Table aria-label={title}>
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
