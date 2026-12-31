import type { ReportBlock, ReportDataset, ReportProps } from '@ew/shared/contracts';
import {
  Button,
  Checkbox,
  Input,
  Label,
  OptionSelect,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from '@ew/ui/components';
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  ChartArea,
  ChartColumn,
  ChartColumnDecreasing,
  ChartColumnStacked,
  ChartLine,
  ChartNoAxesCombined,
  ChartPie,
  ChartScatter,
  Copy,
  Funnel,
  Gauge,
  Grid3x3,
  Hash,
  LayoutGrid,
  Percent,
  ScrollText,
  Sheet,
  Table2,
  Trash2,
  Type,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { useWorkspace } from '../../shared/workspace/workspace';
import { PRESETS, presetModes, resolvePalette, weakContrast } from '../../shared/ui/palette';
import { withFigures } from './domain/figures';
import { FiguresDialog } from './figures-dialog';
import { WhoOpens } from './who-opens';
import { KIND_LABEL, defaultWidth } from './domain/result';

const ICONS: Record<ReportBlock['kind'], LucideIcon> = {
  kpi: Hash,
  gauge: Gauge,
  progress: Percent,
  line: ChartLine,
  area: ChartArea,
  bar: ChartColumn,
  stackedBar: ChartColumnStacked,
  combo: ChartNoAxesCombined,
  waterfall: ChartColumnDecreasing,
  donut: ChartPie,
  treemap: LayoutGrid,
  heatmap: Grid3x3,
  calendar: CalendarDays,
  funnel: Funnel,
  scatter: ChartScatter,
  table: Table2,
  pivot: Sheet,
  statement: ScrollText,
  text: Type,
};
const ORDER: ReportBlock['kind'][] = [
  'kpi',
  'gauge',
  'progress',
  'line',
  'area',
  'bar',
  'stackedBar',
  'combo',
  'waterfall',
  'donut',
  'treemap',
  'heatmap',
  'calendar',
  'funnel',
  'scatter',
  'table',
  'pivot',
  'statement',
  'text',
];

/** Why a kind cannot show a dataset (the pipeline's rules, said before saving), or undefined when it can. */
export function misfit(kind: ReportBlock['kind'], ds: ReportDataset | undefined, measures: number): string | undefined {
  if (kind === 'text') return undefined;
  if (!ds) return 'Needs data';
  if (kind === 'statement') return ds.kind === 'statement' ? undefined : 'Needs a statement';
  if (kind === 'table') return ds.kind === 'statement' ? 'Shows grouped data or a list' : undefined;
  if (kind === 'waterfall')
    return ds.kind === 'statement' || (ds.kind === 'groups' && (ds.dimensions ?? []).length === 0)
      ? undefined
      : 'Needs a statement or totals';
  if (ds.kind !== 'groups') return 'Needs grouped data';
  const dims = ds.dimensions ?? [];
  const n = measures;
  switch (kind) {
    case 'kpi':
    case 'gauge':
    case 'progress':
      return undefined;
    case 'line':
    case 'area':
    case 'bar':
    case 'stackedBar':
      if (dims.length === 0) return 'Needs a grouping';
      return dims.length === 2 && n > 1 ? 'Shows one measure when split by a second grouping' : undefined;
    case 'combo':
      return dims.length === 1 ? undefined : 'Needs one grouping';
    case 'donut':
    case 'treemap':
      return dims.length === 1 && n <= 1 ? undefined : 'Needs one grouping and one measure';
    case 'funnel':
      return (dims.length === 1 && n <= 1) || (dims.length === 0 && n >= 2) ? undefined : 'Needs one grouping, or two or more measures';
    case 'heatmap':
      return dims.length === 2 && n <= 1 ? undefined : 'Needs two groupings and one measure';
    case 'calendar':
      return dims.length === 1 && dims[0]?.bucket === 'day' && n <= 1 ? undefined : 'Needs days and one measure';
    case 'scatter':
      return dims.length === 1 && (n === 2 || n === 3) ? undefined : 'Needs one grouping and two or three measures';
    case 'pivot':
      return dims.length === 2 ? undefined : 'Needs two groupings';
    default:
      return undefined;
  }
}

/** Beside the report; on a phone at the foot of the screen, so that the block being changed stays in sight. */
const PANEL =
  'flex w-full flex-col overflow-y-auto border-hairline bg-paper p-4 max-lg:sticky max-lg:bottom-0 max-lg:z-20 max-lg:max-h-[45dvh] max-lg:border-t max-lg:shadow-overlay lg:w-[380px] lg:border-l';

const WIDTHS: { value: ReportBlock['width'] & number; label: string }[] = [
  { value: 3, label: 'Quarter' },
  { value: 4, label: 'Third' },
  { value: 6, label: 'Half' },
  { value: 8, label: 'Two thirds' },
  { value: 12, label: 'Full' },
];

const newId = (blocks: readonly ReportBlock[], base: string): string => {
  let n = blocks.length + 1;
  while (blocks.some((b) => b.id === `${base}${String(n)}`)) n++;
  return `${base}${String(n)}`;
};

/** Changes to a report's blocks, each returning the next report. */
export const blockEdits = {
  update(r: ReportProps, id: string, patch: Partial<ReportBlock>): ReportProps {
    return { ...r, elements: r.elements.map((b) => (b.id === id ? { ...b, ...patch } : b)) };
  },
  move(r: ReportProps, id: string, by: -1 | 1): ReportProps {
    const list = [...r.elements];
    const i = list.findIndex((b) => b.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return r;
    const [b] = list.splice(i, 1);
    if (b) list.splice(j, 0, b);
    // Positions follow the new order, so a module's later blocks keep their place relative to these.
    return { ...r, elements: list.map((x, k) => ({ ...x, position: k + 1 })) };
  },
  moveTo(r: ReportProps, id: string, before: string): ReportProps {
    if (id === before) return r;
    const list = r.elements.filter((b) => b.id !== id);
    const moving = r.elements.find((b) => b.id === id);
    const at = list.findIndex((b) => b.id === before);
    if (!moving || at < 0) return r;
    list.splice(at, 0, moving);
    return { ...r, elements: list.map((x, k) => ({ ...x, position: k + 1 })) };
  },
  duplicate(r: ReportProps, id: string): { report: ReportProps; id: string } {
    const i = r.elements.findIndex((b) => b.id === id);
    const b = r.elements[i];
    if (!b) return { report: r, id };
    const copy = { ...b, id: newId(r.elements, b.kind) };
    const list = [...r.elements];
    list.splice(i + 1, 0, copy);
    return { report: { ...r, elements: list.map((x, k) => ({ ...x, position: k + 1 })) }, id: copy.id };
  },
  remove(r: ReportProps, id: string): ReportProps {
    return { ...r, elements: r.elements.filter((b) => b.id !== id) };
  },
  add(r: ReportProps): { report: ReportProps; id: string } {
    const groups = Object.entries(r.datasets).find(([, d]) => d.kind === 'groups')?.[0];
    const any = Object.keys(r.datasets)[0];
    const kind: ReportBlock['kind'] = groups !== undefined ? 'kpi' : any !== undefined ? 'table' : 'text';
    const dataset = groups ?? any;
    const block: ReportBlock = {
      id: newId(r.elements, 'block'),
      kind,
      width: defaultWidth(kind),
      position: r.elements.length + 1,
      ...(kind !== 'text' && dataset !== undefined ? { dataset } : { options: { text: 'Write a note for readers of this report.' } }),
    };
    return { report: { ...r, elements: [...r.elements, block] }, id: block.id };
  },
};

/** Measures and formulas a dataset offers. */
function valuesOf(ds: ReportDataset | undefined): { id: string; label: string }[] {
  if (ds?.kind !== 'groups') return [];
  return [...ds.measures.map((m) => ({ id: m.id, label: m.label })), ...(ds.formulas ?? []).map((f) => ({ id: f.id, label: f.label }))];
}

/** The side panel of report edit mode: the selected block's kind, data and look. */
export function ReportEditPanel({
  report,
  selected,
  onChange,
  onSelect,
}: {
  report: ReportProps;
  selected: string | undefined;
  onChange: (next: ReportProps) => void;
  onSelect: (id: string | undefined) => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const [adding, setAdding] = useState(false);
  const block = report.elements.find((b) => b.id === selected);
  if (!block)
    return (
      <aside aria-label="Block settings" className={cn(PANEL, 'gap-3 text-sm text-ink-muted')}>
        <p>Select a block to change what it shows and how it looks, or add one.</p>
        <WhoOpens
          roles={report.roles ?? []}
          onChange={(roles) => {
            onChange({ ...report, roles });
          }}
        />
        <ReportColours
          palette={report.palette}
          onChange={(palette) => {
            onChange({ ...report, palette });
          }}
        />
        <Button
          variant="outline"
          onClick={() => {
            const r = blockEdits.add(report);
            onChange(r.report);
            onSelect(r.id);
          }}
        >
          Add block
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            setAdding(true);
          }}
        >
          Add other figures
        </Button>
        {adding ? (
          <FiguresDialog
            title="Add figures"
            named={false}
            action="Add them"
            onClose={() => {
              setAdding(false);
            }}
            onDone={(f) => {
              onChange(withFigures(meta, report, f));
              setAdding(false);
            }}
          />
        ) : null}
      </aside>
    );
  const ds = block.dataset !== undefined ? report.datasets[block.dataset] : undefined;
  const values = valuesOf(ds);
  const chosen = block.measures && block.measures.length > 0 ? block.measures : values.slice(0, 1).map((v) => v.id);
  const set = (patch: Partial<ReportBlock>): void => {
    onChange(blockEdits.update(report, block.id, patch));
  };
  const setOption = (key: keyof NonNullable<ReportBlock['options']>, value: unknown): void => {
    const drop = value === undefined || value === false || value === '';
    const options: Record<string, unknown> = Object.fromEntries(Object.entries(block.options ?? {}).filter(([k]) => k !== key));
    if (!drop) options[key] = value;
    set({ options });
  };
  const at = report.elements.findIndex((b) => b.id === block.id);
  return (
    <aside aria-label="Block settings" className={cn(PANEL, 'gap-4')}>
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-[12.5px] text-ink-muted">Block</span>
          <span className="truncate text-base font-semibold">{block.title ?? KIND_LABEL[block.kind]}</span>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Move up"
          disabled={at <= 0}
          onClick={() => {
            onChange(blockEdits.move(report, block.id, -1));
          }}
        >
          <ArrowUp aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Move down"
          disabled={at >= report.elements.length - 1}
          onClick={() => {
            onChange(blockEdits.move(report, block.id, 1));
          }}
        >
          <ArrowDown aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Duplicate block"
          onClick={() => {
            const r = blockEdits.duplicate(report, block.id);
            onChange(r.report);
            onSelect(r.id);
          }}
        >
          <Copy aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Remove block"
          onClick={() => {
            onChange(blockEdits.remove(report, block.id));
            onSelect(undefined);
          }}
        >
          <Trash2 aria-hidden />
        </Button>
      </div>
      <Tabs defaultValue="visual" className="gap-4">
        <TabsList className="w-full">
          <TabsTrigger value="visual">Visual</TabsTrigger>
          <TabsTrigger value="data">Data</TabsTrigger>
          <TabsTrigger value="display">Display</TabsTrigger>
        </TabsList>
        <TabsContent value="visual" className="flex flex-col gap-2">
          <span className="text-[12.5px] font-medium">Show as</span>
          <div role="radiogroup" aria-label="Show as" className="grid grid-cols-4 gap-1.5">
            {ORDER.map((k) => {
              const Icon = ICONS[k];
              const why = misfit(k, ds, chosen.length);
              const on = block.kind === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-disabled={why !== undefined}
                  title={why ?? KIND_LABEL[k]}
                  onClick={() => {
                    if (why === undefined && !on) set({ kind: k });
                  }}
                  className={cn(
                    'flex h-[62px] flex-col items-center justify-center gap-1 rounded-[9px] border bg-surface px-0.5 text-[11.5px] font-medium text-neutral-ink',
                    on ? 'border-[1.5px] border-primary-line font-semibold text-ink' : 'border-rule hover:border-rule-strong',
                    why !== undefined && 'cursor-not-allowed opacity-40 hover:border-rule',
                  )}
                >
                  <Icon aria-hidden className="size-5" strokeWidth={1.6} />
                  <span>{KIND_LABEL[k]}</span>
                </button>
              );
            })}
          </div>
          <p className="text-xs text-ink-muted">
            Kinds that do not fit this block&apos;s data are greyed out; hover one to see what it needs. Every chart can also be read as a
            table.
          </p>
        </TabsContent>
        <TabsContent value="data" className="flex flex-col gap-4">
          {block.kind !== 'text' ? (
            <label className="flex flex-col gap-1.5 text-[12.5px] font-medium">
              Data
              <OptionSelect
                aria-label="Data"
                value={block.dataset ?? ''}
                onValueChange={(v) => {
                  set({ dataset: v, measures: [] });
                }}
                options={Object.entries(report.datasets).map(([id, d]) => ({ value: id, label: datasetName(id, d) }))}
              />
            </label>
          ) : null}
          {values.length > 0 ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-[12.5px] font-medium">Measures</legend>
              {values.map((v) => {
                const on = chosen.includes(v.id);
                return (
                  <Label key={v.id} className="flex items-center gap-2 text-sm font-normal">
                    <Checkbox
                      checked={on}
                      onCheckedChange={(c) => {
                        const next = c === true ? [...chosen, v.id] : chosen.filter((x) => x !== v.id);
                        if (next.length > 0) set({ measures: values.map((x) => x.id).filter((x) => next.includes(x)) });
                      }}
                    />
                    {v.label}
                  </Label>
                );
              })}
            </fieldset>
          ) : null}
          {ds?.kind === 'groups' && (ds.dimensions ?? []).length > 0 ? (
            <p className="text-xs text-ink-muted">
              Grouped by{' '}
              {(ds.dimensions ?? []).map((d) => `${d.label ?? d.field}${d.bucket !== undefined ? ` (${d.bucket})` : ''}`).join(' and ')}.
            </p>
          ) : null}
          {block.kind === 'text' ? (
            <label className="flex flex-col gap-1.5 text-[12.5px] font-medium">
              Text
              <Textarea
                aria-label="Text"
                value={block.options?.text ?? ''}
                onChange={(e) => {
                  setOption('text', e.target.value);
                }}
                rows={5}
              />
            </label>
          ) : null}
        </TabsContent>
        <TabsContent value="display" className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-[12.5px] font-medium">
            Title
            <Input
              aria-label="Title"
              value={block.title ?? ''}
              placeholder={KIND_LABEL[block.kind]}
              onChange={(e) => {
                set({ title: e.target.value === '' ? undefined : e.target.value });
              }}
            />
          </label>
          <div className="flex flex-col gap-1.5">
            <span className="text-[12.5px] font-medium">Width</span>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              aria-label="Width"
              value={String(block.width ?? defaultWidth(block.kind))}
              onValueChange={(v) => {
                if (v) set({ width: Number(v) as ReportBlock['width'] });
              }}
              className="w-full"
            >
              {WIDTHS.map((w) => (
                <ToggleGroupItem key={w.value} value={String(w.value)} className="flex-1 text-xs">
                  {w.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          {block.kind !== 'text' && block.kind !== 'statement' && block.kind !== 'table' ? (
            <BlockColours
              block={block}
              onChange={(colors) => {
                set({ colors });
              }}
            />
          ) : null}
          {block.kind === 'kpi' ? (
            <>
              <Toggle
                label="Trend line"
                on={block.options?.trend === true}
                set={(v) => {
                  setOption('trend', v);
                }}
              />
              <Toggle
                label="Change against the comparison"
                on={block.options?.compare !== false}
                set={(v) => {
                  setOption('compare', v ? undefined : false);
                }}
              />
              <Toggle
                label="A rise is bad news (costs)"
                on={block.options?.lowerIsBetter === true}
                set={(v) => {
                  setOption('lowerIsBetter', v);
                }}
              />
            </>
          ) : null}
          {['kpi', 'gauge', 'progress'].includes(block.kind) ? (
            <label className="flex flex-col gap-1.5 text-[12.5px] font-medium">
              Target
              <Input
                aria-label="Target"
                inputMode="decimal"
                value={typeof block.options?.target === 'number' ? String(block.options.target) : ''}
                placeholder="A number"
                onChange={(e) => {
                  const n = Number(e.target.value.replace(/,/g, ''));
                  setOption('target', e.target.value === '' || Number.isNaN(n) ? undefined : n);
                }}
              />
            </label>
          ) : null}
          {['bar', 'stackedBar'].includes(block.kind) ? (
            <>
              <Toggle
                label="Horizontal bars"
                on={block.options?.horizontal === true}
                set={(v) => {
                  setOption('horizontal', v);
                }}
              />
              <Toggle
                label="Shares of 100%"
                on={block.options?.percent === true}
                set={(v) => {
                  setOption('percent', v);
                }}
              />
            </>
          ) : null}
          {block.kind === 'area' ? (
            <Toggle
              label="Stacked"
              on={block.options?.stacked === true}
              set={(v) => {
                setOption('stacked', v);
              }}
            />
          ) : null}
          {block.kind === 'table' ? (
            <Toggle
              label="Totals row"
              on={block.options?.totals !== false}
              set={(v) => {
                setOption('totals', v ? undefined : false);
              }}
            />
          ) : null}
        </TabsContent>
      </Tabs>
    </aside>
  );
}

function Toggle({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }): ReactElement {
  return (
    <Label className="flex items-center justify-between gap-3 text-sm font-normal">
      {label}
      <Switch checked={on} onCheckedChange={set} />
    </Label>
  );
}

export function datasetName(id: string, d: ReportDataset): string {
  const words = id.replace(/([A-Z])/g, ' $1').toLowerCase();
  const name = words.charAt(0).toUpperCase() + words.slice(1);
  if (d.kind === 'statement') return `${name} (statement)`;
  if (d.kind === 'records') return `${name} (list)`;
  const dims = d.dimensions ?? [];
  return dims.length === 0 ? `${name} (totals)` : `${name} (by ${dims.map((x) => x.label ?? x.bucket ?? x.field).join(' and ')})`;
}

/** The report's colours: the workspace's, or one of the presets. */
function ReportColours({
  palette,
  onChange,
}: {
  palette: ReportProps['palette'];
  onChange: (p: ReportProps['palette']) => void;
}): ReactElement {
  const { settings } = useWorkspace();
  const value = palette?.preset ?? 'workspace';
  return (
    <div className="flex flex-col gap-2 text-ink">
      <span className="text-[12.5px] font-medium">Report colours</span>
      <ul aria-label="Report colours" className="flex flex-col gap-1">
        {[{ id: 'workspace' as const, label: 'As the workspace' }, ...PRESETS].map((pr) => {
          const swatch =
            pr.id === 'workspace'
              ? resolvePalette(settings.branding.palette, settings.branding.accent).light.series
              : presetModes(pr.id, settings.branding.accent).light.series;
          return (
            <li key={pr.id}>
              <button
                type="button"
                aria-pressed={value === pr.id}
                onClick={() => {
                  onChange(pr.id === 'workspace' ? undefined : { preset: pr.id });
                }}
                className={`flex w-full items-center gap-2 rounded-control border px-2 py-1.5 text-left text-[12.5px] ${value === pr.id ? 'border-primary-line' : 'border-hairline hover:border-ink/30'}`}
              >
                <span className="flex w-24 shrink-0 gap-0.5" aria-hidden>
                  {swatch.slice(0, 6).map((c, i) => (
                    <span key={i} className="h-3 flex-1 rounded-[2px]" style={{ background: c }} />
                  ))}
                </span>
                {pr.label}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** A block's own colours: series in order, or the two ends of a heat scale. */
function BlockColours({ block, onChange }: { block: ReportBlock; onChange: (c: string[] | undefined) => void }): ReactElement {
  const heat = block.kind === 'heatmap' || block.kind === 'calendar';
  const slots = heat ? 2 : 6;
  const fallback = heat ? ['#fdefc8', '#9a5b02'] : ['#1b252f', '#f59e0b', '#5b7ba6', '#2f9e8f', '#b4643c', '#9aa8bd'];
  const colours = Array.from({ length: slots }, (_, i) => block.colors?.[i] ?? fallback[i] ?? '#888888');
  const weak = colours.filter((c) => weakContrast(c).length > 0).length;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[12.5px] font-medium">{heat ? 'Colours (low to high)' : 'Colours'}</span>
      {block.colors === undefined ? (
        <div className="flex items-center gap-2">
          <span className="text-[12.5px] text-ink-muted">The report’s colours</span>
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              onChange(colours);
            }}
          >
            Choose colours
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Block colours">
            {colours.map((c, i) => (
              <input
                key={i}
                type="color"
                aria-label={heat ? (i === 0 ? 'Low colour' : 'High colour') : `Colour ${String(i + 1)}`}
                value={c}
                onChange={(e) => {
                  const next = [...colours];
                  next[i] = e.target.value;
                  onChange(next);
                }}
                className="size-7 cursor-pointer rounded-control border border-hairline bg-transparent p-0.5"
              />
            ))}
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                onChange(undefined);
              }}
            >
              Use the report’s
            </Button>
          </div>
          {weak > 0 ? (
            <p className="text-[12px] text-attention">Some colours are hard to see on light or dark cards (under 3:1 contrast).</p>
          ) : null}
        </>
      )}
    </div>
  );
}
