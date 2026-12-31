import type { ReportProps } from '@ew/shared/contracts';
import { ActionGroup, Button, DropdownMenuItem, SimpleDialog, cn } from '@ew/ui/components';
import { Download, GripVertical, Link2, Pencil, Printer, Trash2 } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { paletteCss, useStyle } from '../../shared/workspace/appearance';
import { useEditMode } from '../../shared/workspace/edit-mode';
import { ErrorNote, PageTitle, TitleRow } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { ReportBlockView } from './blocks';
import { BlocksLoading } from './blocks/block-loading';
import { ReportEditPanel, blockEdits } from './editor';
import { downloadCsv, downloadWorkbook } from './export';
import { resolvePalette } from '../../shared/ui/palette';
import { describePeriod, usePeriod } from './period';
import { PinMenuItem } from '../sidebar';
import { blockSpan, defaultWidth, type ReportResult } from './domain/result';
import { NotFound } from '../../shared/workspace/not-found';
import { RenameText } from '../../shared/ui/rename-text';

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
  const { id: ws, meta, access } = useWorkspace();
  const def = meta.report(`report:${report}`);
  const edit = useEditMode();
  const editing = edit.target?.kind === 'report' && edit.target.id === `report:${report}` ? edit.reportDraft : undefined;
  const props: ReportProps | undefined = editing ?? def?.props;
  const [selected, setSelected] = useState<string>();
  const [dragging, setDragging] = useState<string>();
  const [removing, setRemoving] = useState(false);
  const remove = useWrite<{ id: string; expectedVersion: number }>('reports.remove');
  const navigate = useNavigate();
  const { dates, compare, valid, bar } = usePeriod(props);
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

  const canEdit = access.capabilities.includes('manageViews');
  const change = (next: ReportProps): void => {
    edit.changeReport(next);
  };
  const blocks = [...props.elements].filter((b) => b.hidden !== true);

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col lg:flex-row', editing && 'max-lg:block max-lg:overflow-y-auto')}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex flex-col gap-3 border-b border-hairline px-6 pt-3.5 pb-3 md:px-8 print:border-0 print:px-0">
          <div className="flex flex-col gap-0.5">
            <span className="text-[13px] text-ink-muted print:hidden">
              <Link to={`/w/${ws}/reports`} className="hover:text-ink">
                Reports
              </Link>
            </span>
            <TitleRow
              actions={
                editing ? undefined : (
                  <ActionGroup
                    label="Report actions"
                    menuLabel="More report actions"
                    menu={
                      <>
                        <PinMenuItem report={def.id} />
                        <DropdownMenuItem
                          disabled={!result.data}
                          onSelect={() => {
                            if (result.data) downloadWorkbook(result.data);
                          }}
                        >
                          <Download aria-hidden />
                          Download for Excel (.xlsx)
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={!result.data}
                          onSelect={() => {
                            if (result.data) downloadCsv(result.data);
                          }}
                        >
                          <Download aria-hidden />
                          Download as CSV
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => {
                            window.print();
                          }}
                        >
                          <Printer aria-hidden />
                          Print or save as PDF
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => {
                            void navigator.clipboard.writeText(window.location.href);
                          }}
                        >
                          <Link2 aria-hidden />
                          Copy link to this view
                        </DropdownMenuItem>
                        {canEdit && def.definedBy === 'tenant' ? (
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => {
                              setRemoving(true);
                            }}
                          >
                            <Trash2 aria-hidden />
                            Delete report
                          </DropdownMenuItem>
                        ) : null}
                      </>
                    }
                  >
                    {canEdit ? (
                      <Button
                        size="lg"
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
                  </ActionGroup>
                )
              }
            >
              <PageTitle>
                {editing ? (
                  <RenameText
                    value={editing.name}
                    label="the report"
                    onRename={(name) => {
                      change({ ...editing, name });
                    }}
                  />
                ) : (
                  props.name
                )}
              </PageTitle>
            </TitleRow>
          </div>
          {props.description !== undefined && !editing ? (
            <p className="-mt-1 max-w-3xl text-sm text-ink-muted">{props.description}</p>
          ) : null}
          {bar(result.data?.previous)}
          <p className="hidden text-sm text-ink-muted print:block">
            {describePeriod(dates)}
            {result.data?.previous ? `, compared with ${describePeriod(result.data.previous)}` : ''}
          </p>
        </header>
        <div
          className={cn(
            'min-h-0 flex-1 overflow-auto px-6 pt-5 pb-8 md:px-8 print:overflow-visible print:px-0',
            editing && 'max-lg:overflow-visible',
          )}
        >
          {!valid ? <ErrorNote error={new Error('The period must end on or after its first day')} /> : null}
          {result.error ? <ErrorNote error={result.error} /> : null}
          {props?.palette ? <ReportPalette palette={props.palette} /> : null}
          {result.isLoading && !result.data ? (
            <BlocksLoading blocks={blocks} />
          ) : (
            <div
              data-report-palette={props?.palette ? 'on' : undefined}
              className={cn('grid grid-cols-12 gap-4', editing && 'gap-[22px]', result.isFetching && 'opacity-80')}
            >
              {blocks.map((b) => (
                <div
                  key={b.id}
                  className={cn(
                    'relative min-w-0',
                    blockSpan(b.width ?? defaultWidth(b.kind), b.kind),
                    editing && 'rounded-xl outline-offset-[6px]',
                    editing &&
                      (selected === b.id ? 'outline-2 outline-primary-line' : 'outline-[1.5px] outline-dashed outline-rule-strong'),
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
                  <div inert={editing !== undefined} className="h-full">
                    <ReportBlockView
                      block={b}
                      data={b.dataset !== undefined ? result.data?.datasets[b.dataset] : undefined}
                      withheld={result.data?.withheld === true}
                      ws={ws}
                      compared={compare !== 'none'}
                      editing={editing !== undefined}
                    />
                  </div>
                </div>
              ))}
              {editing ? (
                <Button
                  variant="outline"
                  className="col-span-12 h-[46px] border-[1.5px] border-dashed border-thread bg-thread-soft font-semibold text-thread"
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
      <SimpleDialog
        open={removing}
        onOpenChange={setRemoving}
        title={`Delete ${def.props.name}?`}
        description="It goes for everyone in the workspace. The records it is about stay."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setRemoving(false);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => {
                remove.mutate({ id: def.id, expectedVersion: meta.version }, { onSuccess: () => void navigate(`/w/${ws}/reports`) });
              }}
            >
              Delete report
            </Button>
          </>
        }
      >
        {remove.error ? <ErrorNote error={remove.error} /> : null}
      </SimpleDialog>
      {editing ? <ReportEditPanel report={editing} selected={selected} onChange={change} onSelect={setSelected} /> : null}
    </div>
  );
}
