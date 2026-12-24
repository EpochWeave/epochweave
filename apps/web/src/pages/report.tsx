import type { ReportBlock, ReportProps } from '@ew/shared/contracts';
import {
  Button,
  ButtonGroup,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  OptionSelect,
  cn,
  formatDate,
} from '@ew/ui/components';
import { ChevronDown, Download, Ellipsis, GripVertical, Link2, Pencil, Printer } from 'lucide-react';
import { useMemo, useState, type ReactElement } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { paletteCss, useStyle } from '../app/appearance';
import { useEditMode } from '../app/edit-mode';
import { ErrorNote, Loading } from '../app/ui';
import { useRead, useWorkspace } from '../app/workspace';
import { AS_OF_PRESETS, RANGE_PRESETS, asOfFor, rangeFor, todayIn } from '../domain/periods';
import { ReportBlockView } from '../reports/blocks';
import { ReportEditPanel, blockEdits } from '../reports/editor';
import { downloadCsv, downloadWorkbook } from '../reports/export';
import { resolvePalette } from '../reports/palette';
import { defaultWidth, type ReportResult } from '../reports/result';
import { RenameText } from './record/edit';
import { NotFound } from './not-found';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SPAN: Record<number, string> = {
  3: 'md:col-span-6 lg:col-span-3',
  4: 'md:col-span-6 lg:col-span-4',
  6: 'lg:col-span-6',
  8: 'lg:col-span-8',
  12: 'lg:col-span-12',
};
const COMPARE = [
  { value: 'none', label: 'No comparison' },
  { value: 'previous', label: 'Previous period' },
  { value: 'lastYear', label: 'Same period last year' },
] as const;
type Compare = (typeof COMPARE)[number]['value'];

const describe = (p: { from?: string; to: string }): string =>
  p.from !== undefined ? `${formatDate(p.from)} to ${formatDate(p.to)}` : `as of ${formatDate(p.to)}`;

/**
 * A report, calculated when opened: its blocks for the period and comparison chosen (kept in the
 * address, so a report is shared as it is). Edit changes its blocks in place; Download and Print
 * take it away.
 */
/** A report's own colours, replacing the workspace's inside its grid. */
function ReportPalette({ palette }: { palette: NonNullable<ReportProps['palette']> }): null {
  const { settings } = useWorkspace();
  const { accent, palette: workspace } = settings.branding;
  useStyle(
    'ew-report-palette',
    paletteCss('[data-report-palette="on"]', resolvePalette(palette, accent, resolvePalette(workspace, accent))),
  );
  return null;
}

export function ReportPage(): ReactElement {
  const { report = '' } = useParams();
  const { id: ws, meta, settings, access } = useWorkspace();
  const def = meta.report(`report:${report}`);
  const edit = useEditMode();
  const editing = edit.target?.kind === 'report' && edit.target.id === `report:${report}` ? edit.reportDraft : undefined;
  const props: ReportProps | undefined = editing ?? def?.props;
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<string>();
  const [dragging, setDragging] = useState<string>();
  const today = todayIn(settings.timeZone);
  const period = props?.period ?? 'range';
  const range = period === 'range';
  const fallback = props?.defaultPeriod ?? (range ? 'thisMonth' : 'today');
  const preset = params.get('preset') ?? (params.has('to') ? 'custom' : fallback);
  const custom = preset === 'custom';
  const dates = useMemo(() => {
    if (period === 'none') return { to: today };
    if (custom) {
      const to = params.get('to') ?? today;
      const from = params.get('from') ?? to;
      return range ? { from, to } : { to };
    }
    if (range) return rangeFor(RANGE_PRESETS.find((p) => p.id === preset)?.id ?? 'thisMonth', today);
    return { to: asOfFor(AS_OF_PRESETS.find((p) => p.id === preset)?.id ?? 'today', today) };
  }, [custom, params, preset, range, today, period]);
  const compare = (params.get('compare') ?? props?.compare ?? 'none') as Compare;
  const valid = DAY.test(dates.to) && (!('from' in dates) || (DAY.test(dates.from) && dates.from <= dates.to));
  const saved = useRead<ReportResult>(
    'reports.run',
    { report: `report:${report}`, ...dates, compare },
    { enabled: def !== undefined && valid && editing === undefined, keepPrevious: true },
  );
  const preview = useRead<ReportResult>(
    'reports.preview',
    { props: editing, ...dates, compare },
    { enabled: editing !== undefined && valid, keepPrevious: true },
  );
  const result = editing ? preview : saved;
  if (!def || !props) return <NotFound />;

  const set = (next: Record<string, string | undefined>): void => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === undefined) p.delete(k);
      else p.set(k, v);
    }
    setParams(p, { replace: true });
  };
  const presets = range ? RANGE_PRESETS : AS_OF_PRESETS;
  const canEdit = access.capabilities.includes('manageViews');
  const change = (next: ReportProps): void => {
    edit.changeReport(next);
  };
  const blocks = [...props.elements].filter((b) => b.hidden !== true);

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex flex-col gap-3 border-b border-hairline px-6 pt-3.5 pb-3 md:px-8 print:border-0 print:px-0">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex min-w-[240px] flex-1 flex-col gap-0.5">
              <span className="text-[13px] text-ink-muted print:hidden">
                <Link to={`/w/${ws}`} className="hover:text-ink">
                  Reports
                </Link>
              </span>
              {editing ? (
                <h1 className="text-2xl font-semibold tracking-tight">
                  <RenameText
                    value={editing.name}
                    label="the report"
                    className="text-2xl font-semibold"
                    onRename={(name) => {
                      change({ ...editing, name });
                    }}
                  />
                </h1>
              ) : (
                <h1 className="text-2xl font-semibold tracking-tight">{props.name}</h1>
              )}
            </div>
            {editing ? null : (
              <ButtonGroup aria-label="Report actions" className="print:hidden">
                {canEdit ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      edit.start({ kind: 'report', id: `report:${report}`, props: def.props });
                      setSelected(undefined);
                    }}
                  >
                    <Pencil aria-hidden />
                    Edit
                  </Button>
                ) : null}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" disabled={!result.data}>
                      <Download aria-hidden />
                      Download
                      <ChevronDown aria-hidden className="text-ink-muted" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onSelect={() => {
                        if (result.data) downloadWorkbook(result.data);
                      }}
                    >
                      Excel workbook (.xlsx)
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        if (result.data) downloadCsv(result.data);
                      }}
                    >
                      CSV file
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        window.print();
                      }}
                    >
                      PDF (print, then save as PDF)
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <Button
                  variant="outline"
                  onClick={() => {
                    window.print();
                  }}
                >
                  <Printer aria-hidden />
                  Print
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="icon" aria-label="More report actions">
                      <Ellipsis aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onSelect={() => {
                        void navigator.clipboard.writeText(window.location.href);
                      }}
                    >
                      <Link2 aria-hidden />
                      Copy link to this view
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </ButtonGroup>
            )}
          </div>
          {props.description !== undefined && !editing ? (
            <p className="-mt-1 max-w-3xl text-sm text-ink-muted">{props.description}</p>
          ) : null}
          {period !== 'none' ? (
            <div role="group" aria-label="Period" className="flex flex-wrap items-end gap-2.5 print:hidden">
              <label className="flex flex-col gap-1 text-[12.5px] text-ink-muted">
                {range ? 'Period' : 'As of'}
                <OptionSelect
                  aria-label={range ? 'Period' : 'As of'}
                  value={preset}
                  onValueChange={(v) => {
                    set(
                      v === 'custom'
                        ? { preset: v, ...('from' in dates ? { from: dates.from } : {}), to: dates.to }
                        : { preset: v, from: undefined, to: undefined },
                    );
                  }}
                  options={[
                    ...presets.map((p) => ({ value: p.id, label: p.label })),
                    { value: 'custom', label: range ? 'Custom dates' : 'A date' },
                  ]}
                  className="w-44"
                />
              </label>
              {custom && range ? (
                <label className="flex flex-col gap-1 text-[12.5px] text-ink-muted">
                  From
                  <Input
                    type="date"
                    aria-label="From"
                    value={'from' in dates ? dates.from : ''}
                    onChange={(e) => {
                      set({ from: e.target.value });
                    }}
                    className="w-40"
                  />
                </label>
              ) : null}
              {custom ? (
                <label className="flex flex-col gap-1 text-[12.5px] text-ink-muted">
                  {range ? 'To' : 'Date'}
                  <Input
                    type="date"
                    aria-label={range ? 'To' : 'Date'}
                    value={dates.to}
                    onChange={(e) => {
                      set({ to: e.target.value });
                    }}
                    className="w-40"
                  />
                </label>
              ) : null}
              <label className="flex flex-col gap-1 text-[12.5px] text-ink-muted">
                Compare to
                <OptionSelect
                  aria-label="Compare to"
                  value={compare}
                  onValueChange={(v) => {
                    set({ compare: v });
                  }}
                  options={COMPARE.map((c) => ({
                    value: c.value,
                    label: !range && c.value !== 'none' ? 'A year earlier' : c.label,
                  })).filter((c, i, all) => all.findIndex((x) => x.label === c.label) === i)}
                  className="w-48"
                />
              </label>
              <p className="pb-2 text-[12.5px] text-ink-muted" aria-live="polite">
                {describe(dates)}
                {result.data?.previous ? `, compared with ${describe(result.data.previous)}` : ''}
              </p>
            </div>
          ) : null}
          <p className="hidden text-sm text-ink-muted print:block">
            {describe(dates)}
            {result.data?.previous ? `, compared with ${describe(result.data.previous)}` : ''}
          </p>
        </header>
        <div className="min-h-0 flex-1 overflow-auto px-6 pt-5 pb-8 md:px-8 print:overflow-visible print:px-0">
          {!valid ? <ErrorNote error={new Error('The period must end on or after its first day')} /> : null}
          {result.error ? <ErrorNote error={result.error} /> : null}
          {props?.palette ? <ReportPalette palette={props.palette} /> : null}
          {result.isLoading && !result.data ? (
            <Loading />
          ) : (
            <div
              data-report-palette={props?.palette ? 'on' : undefined}
              className={cn('grid grid-cols-12 gap-4', editing && 'gap-[22px]', result.isFetching && 'opacity-80')}
            >
              {blocks.map((b) => (
                <div
                  key={b.id}
                  className={cn(
                    'relative col-span-12 min-w-0',
                    SPAN[b.width ?? defaultWidth(b.kind)],
                    editing && 'rounded-xl outline-offset-[6px]',
                    editing && (selected === b.id ? 'outline-2 outline-brand' : 'outline-[1.5px] outline-dashed outline-rule-strong'),
                    dragging === b.id && 'opacity-50',
                  )}
                  {...(editing
                    ? {
                        role: 'button',
                        tabIndex: 0,
                        'aria-pressed': selected === b.id,
                        'aria-label': `Select ${b.title ?? b.kind} block`,
                        draggable: true,
                        onClick: () => {
                          setSelected(b.id);
                        },
                        onKeyDown: (e: React.KeyboardEvent) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelected(b.id);
                          }
                        },
                        onDragStart: () => {
                          setDragging(b.id);
                        },
                        onDragEnd: () => {
                          setDragging(undefined);
                        },
                        onDragOver: (e: React.DragEvent) => {
                          e.preventDefault();
                        },
                        onDrop: (e: React.DragEvent) => {
                          e.preventDefault();
                          if (dragging !== undefined) change(blockEdits.moveTo(editing, dragging, b.id));
                          setDragging(undefined);
                        },
                      }
                    : {})}
                >
                  {editing ? (
                    <GripVertical aria-hidden className="absolute -top-3.5 -left-3.5 z-10 size-4 cursor-grab text-ink-faint" />
                  ) : null}
                  <ReportBlockView
                    block={b}
                    data={b.dataset !== undefined ? result.data?.datasets[b.dataset] : undefined}
                    ws={ws}
                    compared={compare !== 'none'}
                    editing={editing !== undefined}
                  />
                </div>
              ))}
              {editing ? (
                <Button
                  variant="outline"
                  className="col-span-12 h-[46px] border-[1.5px] border-dashed border-brand bg-brand-soft/40 font-semibold text-thread hover:bg-brand-soft"
                  onClick={() => {
                    const r = blockEdits.add(editing);
                    change(r.report);
                    setSelected(r.id);
                  }}
                >
                  + Add block: KPI, chart, table, statement, text…
                </Button>
              ) : null}
              {!editing && blocks.length === 0 ? (
                <p className="col-span-12 text-sm text-ink-muted">This report has no blocks yet.</p>
              ) : null}
            </div>
          )}
        </div>
      </div>
      {editing ? <ReportEditPanel report={editing} selected={selected} onChange={change} onSelect={setSelected} /> : null}
    </div>
  );
}

export type { ReportBlock };
