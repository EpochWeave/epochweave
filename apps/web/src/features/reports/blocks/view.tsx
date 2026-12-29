import type { ReportBlock } from '@ew/shared/contracts';
import { ToggleGroup, ToggleGroupItem, cn } from '@ew/ui/components';
import { ChartLine, Table2 } from 'lucide-react';
import { useState, type ReactElement, type ReactNode } from 'react';
import { useColourMode } from '../../../shared/workspace/appearance';
import { useWorkspace } from '../../../shared/workspace/workspace';
import { namedColour } from '../../../shared/ui/palette';
import { KIND_LABEL, blockMeasures, nothingToShow, type DatasetResult } from '../domain/result';
import { CHART_KINDS, type ColourOf, seriesColour, ColourContext, blockVars } from './colours';
import { Kpi, Target } from './figures';
import { Cartesian, Donut, TreemapBlock, Funnel, Heatmap, Calendar, ScatterBlock, Waterfall } from './charts';
import { GroupsTable, Pivot, RecordsTable, Statement } from './tables';

/** One block of a report: its frame (title, chart or table), and the visual its kind draws. */
export function ReportBlockView({
  block,
  data,
  ws,
  compared,
  withheld = false,
  editing = false,
  actions,
}: {
  block: ReportBlock;
  data: DatasetResult | undefined;
  ws: string;
  compared: boolean;
  /** The report left out blocks that use fields the reader's role does not see. */
  withheld?: boolean;
  editing?: boolean;
  /** Controls at the right of the block's title (pin to a dashboard, or edit-mode controls). */
  actions?: ReactNode;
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
        <div className="flex items-center gap-2">
          <h2 className={cn('flex-1 font-semibold', bare ? 'text-[13px] font-normal text-ink-muted' : 'text-[15px] text-ink')}>{title}</h2>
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
          {actions}
        </div>
        {block.description !== undefined ? <p className="-mt-1 text-[13px] text-ink-muted">{block.description}</p> : null}
        <BlockBody block={block} data={data} withheld={withheld} ws={ws} compared={compared} asTable={asTable} title={title} />
      </section>
    </ColourContext.Provider>
  );
}

function BlockBody({
  block,
  data,
  withheld,
  ws,
  compared,
  asTable,
  title,
}: {
  block: ReportBlock;
  data: DatasetResult | undefined;
  withheld: boolean;
  ws: string;
  compared: boolean;
  asTable: boolean;
  title: string;
}): ReactElement {
  if (block.kind === 'text') return <p className="whitespace-pre-line text-sm text-ink">{block.options?.text ?? ''}</p>;
  if (!data) return <p className="text-sm text-ink-muted">{withheld ? 'Your role does not see these figures.' : 'No data.'}</p>;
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
