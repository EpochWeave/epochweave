import { BoxSkeleton, Loading, Mark, RowsSkeleton, TextSkeleton, cn, skeletonWidth, times } from '@ew/ui/components';
import type { ReactElement, ReactNode } from 'react';
import { CardShape, ChartShape, FigureShape, TableShape } from './block-shapes';
import { PageHeader } from './page';

/**
 * Whole pages before anything about them is known: while the workspace opens, or the page's own code
 * arrives. Names that are the same everywhere are written out; what a workspace arranges for itself is
 * drawn in the arrangement most of them share. Once the layout is known, the page draws its own.
 */

/** A button or field at its real size, in the quiet tone of a control. */
const CONTROL = 'rounded-[9px] opacity-60 pointer-coarse:min-h-11';

/** A list of records: its name, its views, the search and filters, and its rows. */
export function ListPageLoading(): ReactElement {
  return (
    <Loading className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2.5 px-6 pb-2.5 pt-3.5 text-xl">
        <div className="flex-1">
          <TextSkeleton className="w-40" />
        </div>
        <BoxSkeleton className={cn('size-9', CONTROL)} />
        <BoxSkeleton className={cn('h-9 w-28', CONTROL)} />
      </div>
      <div className="flex h-10 items-center gap-6 border-b px-9 text-sm">
        <TextSkeleton className="w-24" />
        <TextSkeleton className="w-20 opacity-60" />
      </div>
      <div className="flex flex-wrap items-center gap-2 px-6 py-2.5">
        <BoxSkeleton className={cn('h-[34px] w-full sm:w-[260px]', CONTROL)} />
        <BoxSkeleton className={cn('h-[34px] w-20', CONTROL)} />
      </div>
      <RowsOfFields rows={10} />
    </Loading>
  );
}

/** Rows under a banded head, five values each; cards of two lines on a phone. */
function RowsOfFields({ rows }: { rows: number }): ReactElement {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden text-sm">
      {times(rows + 1).map((r) => (
        <div
          key={r}
          className={cn(
            'flex shrink-0 items-center gap-6 px-6',
            r === 0
              ? 'h-10 border-y border-hairline bg-head-band text-xs max-sm:hidden'
              : 'h-[45px] border-b border-neutral-soft max-sm:h-[99px]',
          )}
        >
          {times(5).map((c) => (
            <div key={c} className={cn('min-w-0 flex-1', c > 1 && 'max-sm:hidden')}>
              <TextSkeleton className={cn(r === 0 ? 'w-16 opacity-60' : skeletonWidth(r + c), r > 0 && c > 2 && 'opacity-70')} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** A record: its name and actions, its fields at the side, and its first tab. */
export function RecordPageLoading(): ReactElement {
  return (
    <Loading className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-1.5 border-b border-hairline px-6 pb-3 pt-2.5">
        <div className="flex min-h-[26px] items-center text-xs">
          <TextSkeleton className="w-36 opacity-60" />
        </div>
        <div className="flex flex-wrap items-center gap-3 text-2xl">
          <div className="flex flex-[1_1_15rem] items-center pointer-coarse:min-h-11">
            <TextSkeleton className="w-56" />
          </div>
          <BoxSkeleton className={cn('h-8 w-56 max-w-full', CONTROL)} />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-wrap content-start gap-6 px-6 pb-5 pt-4">
        <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-0.5 sm:max-w-[320px]">
          {times(8).map((n) => (
            <div key={n} className="grid min-h-9 grid-cols-[116px_minmax(0,1fr)] items-center px-2.5 py-1.5">
              <TextSkeleton className="w-20 opacity-60" />
              <TextSkeleton className={skeletonWidth(n)} />
            </div>
          ))}
        </div>
        <div className="flex min-w-0 flex-[1_1_480px] flex-col gap-5">
          <Tabs names={2} />
          <TableShape rows={4} />
        </div>
      </div>
    </Loading>
  );
}

function Tabs({ names }: { names: number | readonly string[] }): ReactElement {
  const list = typeof names === 'number' ? times(names).map(() => undefined) : names;
  return (
    <div className="flex gap-0.5 overflow-hidden border-b border-hairline text-sm">
      {list.map((name, i) => (
        <span
          key={name ?? i}
          className={cn(
            'shrink-0 border-b-2 px-3 py-[9px]',
            i === 0 ? 'border-ink font-semibold text-ink' : 'border-transparent text-ink-muted',
          )}
        >
          {name ?? <TextSkeleton className="w-20" />}
        </span>
      ))}
    </div>
  );
}

/** A report or a dashboard: its name, its period, figures in a row, charts and a table. */
export function ReportPageLoading({ label = 'Opening the report' }: { label?: string }): ReactElement {
  return (
    <Loading label={label} className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-3 border-b border-hairline px-6 pb-3 pt-3.5 md:px-8">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-[240px] flex-1 flex-col gap-0.5">
            <span className="text-[13px] text-ink-muted">Reports</span>
            <div className="text-2xl">
              <TextSkeleton className="w-60" />
            </div>
          </div>
          <BoxSkeleton className={cn('h-8 w-52', CONTROL)} />
        </div>
        <div className="flex flex-wrap gap-2">
          <BoxSkeleton className={cn('h-8 w-40', CONTROL)} />
          <BoxSkeleton className={cn('h-8 w-40', CONTROL)} />
        </div>
      </div>
      <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-12 gap-4 overflow-hidden px-6 pb-8 pt-5 md:px-8">
        {times(4).map((n) => (
          <CardShape key={n} quiet className="col-span-6 lg:col-span-3">
            <FigureShape />
          </CardShape>
        ))}
        {times(2).map((n) => (
          <CardShape key={n} className="col-span-12 lg:col-span-6">
            <ChartShape />
          </CardShape>
        ))}
        <CardShape className="col-span-12">
          <TableShape />
        </CardShape>
      </div>
    </Loading>
  );
}

/** Two groups of links in two columns, each with a mark, a name and a line under it. */
export function ReportListLoading(): ReactElement {
  return (
    <Loading>
      <PageHeader
        title="Reports"
        description="Reports and dashboards. Pin any report block to a dashboard to keep the numbers you check together."
      />
      <div className="flex max-w-4xl flex-col gap-8 px-6 pb-10 pt-2">
        {['Dashboards', 'Reports'].map((name, i) => (
          <div key={name} className="flex flex-col gap-3">
            <p className="text-sm font-medium text-ink-muted">{name}</p>
            <LinksLoading links={i === 0 ? 2 : 6} />
          </div>
        ))}
      </div>
    </Loading>
  );
}

/** Links two to a row, as reports and dashboards are listed. */
export function LinksLoading({ links }: { links: number }): ReactElement {
  return (
    <div className="grid gap-px overflow-hidden rounded-sheet border border-rule bg-rule sm:grid-cols-2">
      <RowsSkeleton rows={links} lead="tile" className="bg-paper px-4 py-3" />
    </div>
  );
}

/** A page with tabs over a table, such as approvals and workflows. */
export function TabbedPageLoading({
  title,
  description,
  tabs,
}: {
  title: string;
  description: string;
  tabs: readonly string[];
}): ReactElement {
  return (
    <Loading>
      <PageHeader title={title} description={description} />
      <div className="px-6">
        <Tabs names={tabs} />
        <div className="py-6">
          <TableShape rows={7} />
        </div>
      </div>
    </Loading>
  );
}

/** The top of a page that sits under another: the way back to it, and its name. */
function CrumbHeader({ crumb, title }: { crumb?: string; title: ReactNode }): ReactElement {
  return (
    <div className="flex flex-col gap-1.5 border-b border-hairline px-6 pb-3 pt-2.5">
      <div className="flex min-h-[26px] items-center text-xs text-ink-muted">{crumb}</div>
      <div className="text-2xl font-semibold tracking-tight text-ink">{title}</div>
    </div>
  );
}

/** Settings: the menu of pages at the side, and groups of settings. */
export function SettingsPageLoading(): ReactElement {
  return (
    <Loading label="Opening settings" className="flex min-h-full flex-1 flex-col">
      <CrumbHeader crumb="Settings /" title={<TextSkeleton className="w-40" />} />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="border-b border-hairline px-6 py-3 md:hidden">
          <BoxSkeleton className={cn('h-8 w-full', CONTROL)} />
        </div>
        <div className="hidden w-60 shrink-0 flex-col gap-4 border-r border-hairline px-3.5 py-4 md:flex">
          {[7, 4, 2].map((pages) => (
            <div key={pages} className="px-2.5">
              <div className="mb-1 text-[12.5px]">
                <TextSkeleton className="w-20 opacity-60" />
              </div>
              <RowsSkeleton rows={pages} lead="icon" lines={1} className="h-8 text-sm" />
            </div>
          ))}
        </div>
        <div className="min-w-0 flex-1 px-6 pb-16 pt-6 md:px-10">
          <SettingsLoading groups={2} />
        </div>
      </div>
    </Loading>
  );
}

/** Groups of settings: a heading over rows, each a name with its control beside it. */
export function SettingsLoading({ groups, rows = 4 }: { groups: number; rows?: number }): ReactElement {
  return (
    <div className="flex flex-col gap-8">
      {times(groups).map((g) => (
        <div key={g} className="flex max-w-[880px] flex-col gap-3">
          <div className="text-[15px]">
            <TextSkeleton className="w-32" />
          </div>
          <div className="divide-y divide-hairline rounded-xl border border-hairline bg-surface">
            {times(rows).map((r) => (
              <div key={r} className="grid items-center gap-2 px-[18px] py-3.5 sm:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] sm:gap-6">
                <TextSkeleton className={skeletonWidth(r)} />
                <BoxSkeleton className="h-8 w-full rounded-lg opacity-60" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** One column of settings under a name: your profile, and publishing. */
export function ColumnPageLoading({ crumb, title }: { crumb: string; title?: string }): ReactElement {
  return (
    <Loading className="flex min-h-full flex-1 flex-col">
      <CrumbHeader crumb={crumb} title={title ?? <TextSkeleton className="w-48" />} />
      <div className="mx-auto w-full max-w-[840px] px-6 pb-16 pt-6 md:px-10">
        <SettingsLoading groups={3} rows={2} />
      </div>
    </Loading>
  );
}

/** A workflow: its name and actions, its steps down the canvas, and the selected one's settings beside them. */
export function CanvasPageLoading(): ReactElement {
  return (
    <Loading label="Opening the workflow" className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-end justify-between gap-4 px-6 pb-3 pt-5">
        <BoxSkeleton className={cn('h-8 w-72', CONTROL)} />
        <BoxSkeleton className={cn('h-8 w-28', CONTROL)} />
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_26rem] border-t border-rule">
        <div className="flex min-h-0 flex-col items-center overflow-hidden px-6 py-10">
          {times(4).map((n) => (
            <div key={n} className="flex flex-col items-center">
              {n > 0 ? <span className="h-[60px] w-px bg-rule" /> : null}
              <div className="flex w-80 flex-col gap-1 rounded-lg border border-rule bg-background px-4 py-3 shadow-sm">
                <div className="text-xs">
                  <TextSkeleton className="w-16 opacity-60" />
                </div>
                <div className="text-sm">
                  <TextSkeleton className={n % 2 === 0 ? 'w-44' : 'w-56'} />
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-5 border-l border-rule px-4 pt-3">
          <Tabs names={['Settings', 'Runs', 'Versions']} />
          {times(4).map((n) => (
            <div key={n} className="flex flex-col gap-1.5 text-sm">
              <TextSkeleton className={skeletonWidth(n)} />
              <BoxSkeleton className="h-8 w-full rounded-lg opacity-60" />
            </div>
          ))}
        </div>
      </div>
    </Loading>
  );
}

/** The studio: the conversation, and the setup it drafts beside it. */
export function StudioLoading(): ReactElement {
  return (
    <Loading label="Opening Build with AI" className="flex min-h-0 flex-1 flex-col bg-ground">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-5 pb-2.5 pt-4">
        <p className="text-2xl font-semibold tracking-tight text-ink">Build with AI</p>
        <p className="text-sm text-ink-muted">
          Describe a change to how the workspace is set up. You see and test it before anything is added.
        </p>
      </div>
      <div className="flex min-h-0 flex-1 gap-3 px-3 pb-3">
        <div className="mx-auto flex min-w-0 max-w-2xl flex-1 flex-col gap-4 rounded-2xl bg-paper p-5 shadow-sheet">
          <TextSkeleton className="w-40" />
          <div>
            <TextSkeleton className="w-full" />
            <TextSkeleton className="w-4/5" />
          </div>
          <span className="flex-1" />
          <BoxSkeleton className="h-36 w-full rounded-xl opacity-60" />
        </div>
        <div className="hidden min-w-0 flex-1 rounded-2xl border border-dashed border-rule-strong lg:block" />
      </div>
    </Loading>
  );
}

/** Setting up: the steps at the side, and the first one's card. */
export function SetupLoading(): ReactElement {
  return (
    <Loading label="Opening setup" className="flex min-h-0 flex-1 flex-col bg-ground">
      <div className="flex items-center gap-3.5 px-5 py-3 md:px-7">
        <span className="grid size-10 place-items-center rounded-[11px] bg-night">
          <Mark className="w-7 text-night-ink" />
        </span>
        <TextSkeleton className="w-48" />
      </div>
      <div className="mx-auto flex w-full max-w-[1240px] flex-1 flex-wrap items-start gap-10 px-5 pb-7 pt-3 md:px-7">
        <div className="flex flex-[0_1_15rem] flex-col pt-2">
          {['Your business', 'Where you work', 'Money', 'What you do'].map((step, i) => (
            <div key={step} className="grid grid-cols-[28px_1fr] gap-3">
              <span className="flex flex-col items-center gap-1">
                <BoxSkeleton className="size-7 rounded-full" />
                {i < 3 ? <span className="min-h-[18px] w-0.5 flex-1 bg-rule" /> : null}
              </span>
              <span className="pb-4 pt-1 text-ink-muted">{step}</span>
            </div>
          ))}
        </div>
        <div className="flex min-w-0 flex-[999_1_35rem] flex-col rounded-2xl bg-paper shadow-sheet">
          <div className="flex flex-col gap-5 px-6 pb-7 pt-8 md:px-10 md:pt-9">
            <div className="text-[28px]">
              <TextSkeleton className="w-80" />
            </div>
            <TextSkeleton className="w-[28rem]" />
            {times(2).map((n) => (
              <div key={n} className="flex max-w-xl flex-col gap-1.5 text-sm">
                <TextSkeleton className={skeletonWidth(n)} />
                <BoxSkeleton className="h-8 w-full rounded-lg opacity-60" />
              </div>
            ))}
          </div>
          <div className="flex justify-end border-t border-rule px-6 py-4 md:px-10">
            <BoxSkeleton className={cn('h-8 w-24', CONTROL)} />
          </div>
        </div>
      </div>
    </Loading>
  );
}

/** A full-window screen such as a till: its own bar, things to choose, and what was chosen. */
export function ScreenPageLoading(): ReactElement {
  return (
    <Loading label="Opening the screen" className="flex min-h-0 flex-1 flex-col bg-ground text-[15px]">
      <div className="flex h-14 shrink-0 items-center gap-4 bg-night px-5">
        <Mark className="size-[26px] text-night-ink" label="" />
        <TextSkeleton className="w-32 bg-white/15" />
      </div>
      <div className="flex min-h-0 flex-1 flex-wrap gap-4 overflow-hidden p-4">
        <div className="flex min-w-0 flex-[999_1_32rem] flex-col gap-3">
          <BoxSkeleton className="h-11 w-full rounded-xl" />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {times(9).map((n) => (
              <div key={n} className="flex min-h-24 flex-col justify-between rounded-xl border border-rule bg-paper p-3.5">
                <TextSkeleton className={skeletonWidth(n)} />
                <TextSkeleton className="w-16" />
              </div>
            ))}
          </div>
        </div>
        <div className="flex min-h-[28rem] flex-[1_1_380px] flex-col gap-3 rounded-2xl bg-paper p-5 text-[20px] lg:max-w-[440px]">
          <TextSkeleton className="w-28" />
        </div>
      </div>
    </Loading>
  );
}
