import type { ReportBlock, ReportProps } from '@ew/shared/contracts';
import {
  Button,
  ButtonGroup,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  SimpleDialog,
  cn,
} from '@ew/ui/components';
import { Ellipsis, GripVertical, Pencil, Printer, Trash2, X } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useEditMode } from '../app/edit-mode';
import { ErrorNote, Loading } from '../app/ui';
import { useRead, useWorkspace, useWrite } from '../app/workspace';
import { ReportBlockView } from '../reports/blocks';
import { blockEdits } from '../reports/editor';
import { describePeriod, usePeriod } from '../reports/period';
import { defaultWidth, type ReportResult } from '../reports/result';
import { NotFound } from './not-found';
import { RenameText } from './record/edit';

const SPAN: Record<number, string> = {
  3: 'md:col-span-6 lg:col-span-3',
  4: 'md:col-span-6 lg:col-span-4',
  6: 'lg:col-span-6',
  8: 'lg:col-span-8',
  12: 'lg:col-span-12',
};
const WIDTHS = [3, 4, 6, 8, 12] as const;
const WIDTH_LABEL: Record<(typeof WIDTHS)[number], string> = {
  3: 'A quarter',
  4: 'A third',
  6: 'Half',
  8: 'Two thirds',
  12: 'Full width',
};

interface Loaded {
  readonly id: string;
  readonly props: ReportProps;
  readonly shared: boolean;
  readonly version: number;
}

/** The dashboard id from the address: `mine:<uuid>` stays, anything else is a workspace report. */
const idOf = (param: string): string => (param.startsWith('mine:') ? param : `report:${param}`);

/**
 * A dashboard (spec workspace-start section 5): blocks pinned from reports, run for one period.
 * Where each block came from shows only in edit mode, where blocks move, resize and go.
 */
export function DashboardPage(): ReactElement {
  const { dashboard = '' } = useParams();
  const id = idOf(dashboard);
  const { id: ws, meta, can } = useWorkspace();
  const edit = useEditMode();
  const navigate = useNavigate();
  const loaded = useRead<Loaded>('dashboards.get', { id });
  const editing = edit.target?.kind === 'dashboard' && edit.target.id === id ? edit.reportDraft : undefined;
  const props = editing ?? loaded.data?.props;
  const { dates, compare, valid, bar } = usePeriod(props);
  const result = useRead<ReportResult>(
    'dashboards.run',
    { id, ...dates, compare },
    { enabled: loaded.data !== undefined && valid, keepPrevious: true },
  );
  const [dragging, setDragging] = useState<string>();
  const [removing, setRemoving] = useState(false);
  const remove = useWrite<{ id: string; version?: number }>('dashboards.remove');
  if (loaded.isLoading) return <Loading label="Opening the dashboard" />;
  if (loaded.error || !loaded.data || !props) {
    if (loaded.error && (loaded.error as { code?: string }).code !== 'NOT_FOUND')
      return (
        <div className="p-6">
          <ErrorNote error={loaded.error} />
        </div>
      );
    return <NotFound />;
  }
  const d = loaded.data;
  const mayEdit = !d.shared || can('manageViews');
  const blocks = props.elements.filter((b) => b.hidden !== true);
  const change = (next: ReportProps): void => {
    edit.changeReport(next);
  };
  const setBlock = (blockId: string, patch: Partial<ReportBlock>): void => {
    if (!editing) return;
    change({ ...editing, elements: editing.elements.map((b) => (b.id === blockId ? { ...b, ...patch } : b)) });
  };
  const reportName = (reportId: string): string => meta.report(reportId)?.props.name ?? 'a report that was removed';
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-col gap-3 border-b border-hairline px-6 pb-3 pt-3.5 md:px-8 print:border-0 print:px-0">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-[240px] flex-1 flex-col gap-0.5">
            <span className="text-[13px] text-ink-muted print:hidden">
              <Link to={`/w/${ws}/reports`} className="hover:text-ink">
                Reports
              </Link>
              {' · '}
              {d.shared ? 'Shared dashboard' : 'Your dashboard'}
            </span>
            {editing ? (
              <h1 className="text-2xl font-semibold tracking-tight">
                <RenameText
                  value={editing.name}
                  label="the dashboard"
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
            <ButtonGroup aria-label="Dashboard actions" className="print:hidden">
              {mayEdit ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    edit.start({ kind: 'dashboard', id, props: d.props, version: d.version, shared: d.shared });
                  }}
                >
                  <Pencil aria-hidden />
                  Edit
                </Button>
              ) : null}
              <Button
                variant="outline"
                onClick={() => {
                  window.print();
                }}
              >
                <Printer aria-hidden />
                Print
              </Button>
              {mayEdit ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="icon" aria-label="More dashboard actions">
                      <Ellipsis aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => {
                        setRemoving(true);
                      }}
                    >
                      <Trash2 aria-hidden />
                      Delete dashboard
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </ButtonGroup>
          )}
        </div>
        {bar(result.data?.previous)}
        <p className="hidden text-sm text-ink-muted print:block">
          {describePeriod(dates)}
          {result.data?.previous ? `, compared with ${describePeriod(result.data.previous)}` : ''}
        </p>
      </header>
      <div className="min-h-0 flex-1 overflow-auto px-6 pb-8 pt-5 md:px-8 print:overflow-visible print:px-0">
        {!valid ? <ErrorNote error={new Error('The period must end on or after its first day')} /> : null}
        {result.error ? <ErrorNote error={result.error} /> : null}
        {blocks.length === 0 ? (
          <div className="mx-auto flex max-w-md flex-col items-center gap-2 py-16 text-center">
            <h2 className="text-[17px] font-semibold text-ink">Nothing pinned yet</h2>
            <p className="text-sm text-ink-muted">Open a report and use the pin on any block to add it here.</p>
            <Button variant="outline" asChild className="mt-2">
              <Link to={`/w/${ws}/reports`}>Go to reports</Link>
            </Button>
          </div>
        ) : result.isLoading && !result.data ? (
          <Loading />
        ) : (
          <div className={cn('grid grid-cols-12 gap-4', editing && 'gap-[22px]', result.isFetching && 'opacity-80')}>
            {blocks.map((b) => {
              const width = b.width ?? defaultWidth(b.kind);
              return (
                <div
                  key={b.id}
                  className={cn(
                    'relative col-span-12 min-w-0',
                    SPAN[width],
                    editing && 'rounded-xl outline-offset-[6px] outline-[1.5px] outline-dashed outline-rule-strong',
                    dragging === b.id && 'opacity-50',
                  )}
                  {...(editing
                    ? {
                        draggable: true,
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
                          if (dragging !== undefined && dragging !== b.id) change(blockEdits.moveTo(editing, dragging, b.id));
                          setDragging(undefined);
                        },
                      }
                    : {})}
                >
                  {editing ? (
                    <GripVertical aria-hidden className="absolute -left-3.5 -top-3.5 z-10 size-4 cursor-grab text-ink-faint" />
                  ) : null}
                  <ReportBlockView
                    block={b}
                    data={b.dataset !== undefined ? result.data?.datasets[b.dataset] : undefined}
                    ws={ws}
                    compared={compare !== 'none'}
                    editing={editing !== undefined}
                    {...(editing
                      ? {
                          actions: (
                            <span className="flex items-center gap-1">
                              {b.source ? (
                                <Link
                                  to={`/w/${ws}/r/${b.source.report.slice('report:'.length)}`}
                                  className="text-xs text-ink-muted underline underline-offset-2 hover:text-ink"
                                >
                                  From {reportName(b.source.report)}
                                </Link>
                              ) : null}
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 text-xs text-ink-muted"
                                    aria-label={`Width of ${b.title ?? 'this block'}`}
                                  >
                                    {WIDTH_LABEL[width]}
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  {WIDTHS.map((w) => (
                                    <DropdownMenuItem
                                      key={w}
                                      onSelect={() => {
                                        setBlock(b.id, { width: w });
                                      }}
                                    >
                                      {WIDTH_LABEL[w]}
                                    </DropdownMenuItem>
                                  ))}
                                </DropdownMenuContent>
                              </DropdownMenu>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="size-7 text-ink-muted"
                                aria-label={`Remove ${b.title ?? 'this block'}`}
                                onClick={() => {
                                  change({ ...editing, elements: editing.elements.filter((x) => x.id !== b.id) });
                                }}
                              >
                                <X aria-hidden />
                              </Button>
                            </span>
                          ),
                        }
                      : {})}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
      <SimpleDialog
        open={removing}
        onOpenChange={setRemoving}
        title={`Delete ${props.name}?`}
        description={
          d.shared
            ? 'It goes for everyone in the workspace. The reports its blocks came from stay.'
            : 'The reports its blocks came from stay.'
        }
        actions={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setRemoving(false);
              }}
            >
              Keep it
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => {
                remove.mutate(
                  { id, ...(d.shared ? { version: d.version } : {}) },
                  {
                    onSuccess: () => {
                      setRemoving(false);
                      void navigate(`/w/${ws}/reports`);
                    },
                  },
                );
              }}
            >
              Delete dashboard
            </Button>
          </>
        }
      >
        {remove.error ? <ErrorNote error={remove.error} /> : null}
      </SimpleDialog>
    </div>
  );
}
