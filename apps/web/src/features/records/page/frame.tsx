import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Button, Input, SimpleDialog, Tabs, TabsContent, TabsList, TabsTrigger, cn, useToast } from '@ew/ui/components';
import type { LayoutElement } from '@ew/shared/contracts';
import { ChevronLeft, ChevronRight, ExternalLink, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ReactElement } from 'react';
import { Link, useNavigate } from 'react-router';
import { describeError } from '../../../shared/api/client';
import { useEditMode } from '../../../shared/workspace/edit-mode';
import { usePhone } from '../../../shared/ui/phone';
import { useSession } from '../../../shared/workspace/session';
import { ErrorNote } from '../../../shared/ui/page';
import { useWorkspace, useWrite } from '../../../shared/workspace/workspace';
import { childrenOf, layoutFor, moveElement, pictureKind, sectionFields, shows, type PageLayout } from '../../../shared/metadata/layout';
import { isFileField } from '../../../shared/format/files';
import { asText, type RecordJson } from '../../../shared/format/values';
import { RecordAvatar } from '../../../shared/ui/option-mark';
import { RecordApprovals } from './approvals';
import { RecordActions } from './actions';
import { Block } from './blocks';
import { AddBlock, EditBlock, EditFieldPanel, EditTabs } from './edit-layout';
import { InlineField } from '../fields/inline-field';
import { canEditField, RecordRightsProvider, useRecordEditor, useRecordRights, useRightsFor, type RecordEditor } from './use-record';
import { StageList } from './stage';
import { SaveHint } from '../fields/save-hint';
import { ShareDialog } from './share';
import { recordTitle } from '../../../shared/metadata/record-title';

/** Where the record sits in the list it was opened from, for previous and next. */
function useListPosition(ws: string, object: string, id: string): { at: number; total: number; prev?: string; next?: string } | undefined {
  try {
    const raw = window.sessionStorage.getItem(`ew.list.${ws}.${object}`);
    const ids = raw === null ? [] : (JSON.parse(raw) as unknown);
    if (!Array.isArray(ids)) return undefined;
    const at = ids.indexOf(id);
    if (at < 0) return undefined;
    const prev = ids[at - 1] as unknown;
    const next = ids[at + 1] as unknown;
    return { at: at + 1, total: ids.length, ...(typeof prev === 'string' ? { prev } : {}), ...(typeof next === 'string' ? { next } : {}) };
  } catch {
    return undefined;
  }
}

/** The layout this page draws: the draft when it is being edited, else the saved or generated one. */
function usePageLayout(object: string): { layout: PageLayout; elements: readonly LayoutElement[]; editing: boolean } {
  const { meta } = useWorkspace();
  const edit = useEditMode();
  const saved = layoutFor(meta, object);
  const editing = edit.target?.kind === 'layout' && edit.target.layout.id === saved.id;
  return { layout: saved, elements: editing ? (edit.layoutDraft ?? saved.elements) : saved.elements, editing };
}

/**
 * A record's page or drawer. The same layout draws both: the drawer shows the title, the actions,
 * the stage list and the first section, and the blocks a layout allows in the drawer.
 */
export function RecordFrame({
  loaded,
  variant = 'page',
  onClose,
  onEdit,
}: {
  loaded: RecordJson;
  variant?: 'page' | 'drawer';
  onClose?: () => void;
  /** The drawer's Edit button: change the record's fields in a form. */
  onEdit?: () => void;
}): ReactElement {
  const { id: ws, meta, can } = useWorkspace();
  const edit = useEditMode();
  const editor = useRecordEditor(loaded);
  const record = editor.record;
  const rights = useRightsFor(record);
  const { layout, elements, editing: editingLayout } = usePageLayout(record.object);
  const editing = editingLayout && variant === 'page';
  const o = meta.object(record.object);
  const title = recordTitle(meta, record);
  const picture = pictureKind(meta, record.object);
  const picField = o?.props.picture?.field;
  const pos = useListPosition(ws, record.object, record.id);
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const actions = childrenOf(elements, 'action');
  const page = variant === 'page';
  const actionGroup = (
    <RecordActions
      record={record}
      actions={actions}
      onChanged={editor.replace}
      canChange={rights.move ?? rights.update}
      onShare={
        (rights.move ?? rights.update)
          ? () => {
              setSharing(true);
            }
          : undefined
      }
      onDelete={
        rights.delete
          ? () => {
              setDeleting(true);
            }
          : undefined
      }
      onEditLayout={
        page && can('manageViews')
          ? () => {
              edit.start({ kind: 'layout', layout, object: record.object });
            }
          : undefined
      }
    />
  );
  const avatar =
    picture !== undefined ? (
      <RecordAvatar
        name={title}
        kind={picture}
        src={picField !== undefined ? (record.values[picField] as string | undefined) : undefined}
        size={page ? 'lg' : 'md'}
      />
    ) : null;
  const dialogs = (
    <>
      {sharing ? (
        <ShareDialog
          record={record}
          onClose={() => {
            setSharing(false);
          }}
        />
      ) : null}
      <DeleteDialog record={record} open={deleting} onOpenChange={setDeleting} {...(onClose !== undefined ? { onDeleted: onClose } : {})} />
    </>
  );
  if (!page)
    return (
      <RecordRightsProvider value={rights}>
        <div className="flex h-full min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-hairline px-5 py-3.5">
            <span className="flex-1 text-xs text-ink-muted">{o?.props.labelSingular} preview</span>
            <Button asChild variant="outline" size="sm" className="h-8 rounded-lg px-2.5 text-xs font-medium">
              <Link to={`/w/${ws}/o/${record.object}/${record.id}`}>
                <ExternalLink aria-hidden />
                Open page
              </Link>
            </Button>
            {onClose !== undefined ? (
              <Button variant="ghost" size="icon" aria-label="Close" className="size-8 rounded-lg text-ink-muted" onClick={onClose}>
                <X aria-hidden />
              </Button>
            ) : null}
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-[18px] overflow-y-auto px-6 py-5">
            <div className="flex flex-col gap-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                {avatar}
                <TitleHeading record={record} title={title} editor={editor} size="text-lg" />
              </div>
              {actionGroup}
            </div>
            <RecordApprovals object={record.object} id={record.id} compact />
            <FieldPanel record={record} editor={editor} elements={elements} drawer />
            {childrenOf(elements, 'block')
              .filter((b) => b.drawer !== false && shows(b, { drawer: true, ...stageOf(meta, record) }) && b.block === 'timeline')
              .slice(0, 1)
              .map((b) => (
                <Block key={b.id} element={b} record={record} compact />
              ))}
          </div>
          <div className="flex justify-end gap-2 border-t border-hairline px-5 py-3.5">
            {onEdit !== undefined && rights.update ? (
              <Button variant="outline" className="h-9 rounded-[9px] px-3.5" onClick={onEdit}>
                Edit
              </Button>
            ) : null}
            <Button asChild className="h-9 rounded-[9px] px-3.5 font-semibold">
              <Link to={`/w/${ws}/o/${record.object}/${record.id}`}>Open full page</Link>
            </Button>
          </div>
          {dialogs}
        </div>
      </RecordRightsProvider>
    );
  return (
    <RecordRightsProvider value={rights}>
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="flex flex-col gap-1.5 border-b border-hairline px-6 pb-3 pt-2.5">
          <div className="flex min-h-[26px] items-center gap-2 text-xs text-ink-muted">
            <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5">
              <Link to={`/w/${ws}/o/${record.object}`} className="hover:text-ink hover:underline">
                {o?.props.labelPlural}
              </Link>
              <span aria-hidden>/</span>
              <span className="truncate text-ink">{title}</span>
            </nav>
            {pos !== undefined ? (
              <span className="flex items-center gap-2">
                <span className="ew-figures">
                  {pos.at} of {pos.total}
                </span>
                <span className="flex gap-1.5">
                  <Button
                    asChild={pos.prev !== undefined}
                    variant="outline"
                    size="icon-xs"
                    className="size-[26px] rounded-[7px] text-ink-muted"
                    disabled={pos.prev === undefined}
                    aria-label="Previous record"
                  >
                    {pos.prev !== undefined ? (
                      <Link to={`/w/${ws}/o/${record.object}/${pos.prev}`}>
                        <ChevronLeft aria-hidden />
                      </Link>
                    ) : (
                      <ChevronLeft aria-hidden />
                    )}
                  </Button>
                  <Button
                    asChild={pos.next !== undefined}
                    variant="outline"
                    size="icon-xs"
                    className="size-[26px] rounded-[7px] text-ink-muted"
                    disabled={pos.next === undefined}
                    aria-label="Next record"
                  >
                    {pos.next !== undefined ? (
                      <Link to={`/w/${ws}/o/${record.object}/${pos.next}`}>
                        <ChevronRight aria-hidden />
                      </Link>
                    ) : (
                      <ChevronRight aria-hidden />
                    )}
                  </Button>
                </span>
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex min-w-0 flex-[1_1_15rem] items-center gap-3">
              {avatar}
              <TitleHeading record={record} title={title} editor={editor} size="text-2xl" />
            </div>
            {actionGroup}
          </div>
        </header>
        <RecordApprovals object={record.object} id={record.id} />
        <div className="flex min-h-0 flex-1 flex-wrap content-start gap-6 px-6 pb-5 pt-4">
          <aside aria-label="Details" className="flex min-w-0 flex-[1_1_280px] sm:max-w-[320px] flex-col gap-3.5">
            {editing ? <EditFieldPanel object={record.object} /> : <FieldPanel record={record} editor={editor} elements={elements} />}
          </aside>
          <div className="min-w-0 flex-[1_1_480px]">
            <MainArea record={record} elements={elements} editing={editing} />
          </div>
        </div>
        {dialogs}
      </div>
    </RecordRightsProvider>
  );
}

/**
 * The record's name as its heading, changed where it is: click it (or Enter on it), type, Enter
 * saves and Escape puts it back. Only when you may change the record and its name is plain text.
 */
function TitleHeading({
  record,
  title,
  editor,
  size,
}: {
  record: RecordJson;
  title: string;
  editor: RecordEditor;
  size: string;
}): ReactElement {
  const { meta } = useWorkspace();
  const rights = useRecordRights();
  const field = meta.titleField(record.object);
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState<string>();
  const hintId = useId();
  const heading = cn('min-w-0 font-semibold max-sm:[overflow-wrap:anywhere] sm:truncate tracking-tight text-ink', size);
  if (!rights.update || field?.props.type !== 'text' || field.props.readOnly === true) return <h1 className={heading}>{title}</h1>;
  const label = field.props.label;
  const save = async (): Promise<void> => {
    const v = (draft ?? '').trim();
    if (v === '' && field.props.required === true) {
      setError(`Enter ${label.toLowerCase()}`);
      return;
    }
    if (v === (record.values[field.props.key] ?? '')) {
      setDraft(undefined);
      return;
    }
    const problem = await editor.save(field.props.key, v === '' ? null : v);
    if (problem === undefined) {
      setDraft(undefined);
      setError(undefined);
    } else setError(problem);
  };
  const cancel = (): void => {
    setDraft(undefined);
    setError(undefined);
  };
  if (draft !== undefined)
    return (
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h1 className="sr-only">{title}</h1>
        <Input
          autoFocus
          aria-label={label}
          aria-invalid={error !== undefined}
          value={draft}
          className={cn('h-auto px-2 py-0.5 font-semibold tracking-tight', size)}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void save();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              cancel();
            }
          }}
        />
        {error !== undefined ? (
          <p role="alert" className="text-sm text-refused">
            {error}
          </p>
        ) : null}
        <SaveHint keys="Enter" busy={false} onSave={() => void save()} onCancel={cancel} />
      </div>
    );
  // The heading keeps the record's name; the button says how to change it as a description.
  return (
    <>
      <h1 className={heading}>
        <button
          type="button"
          aria-describedby={hintId}
          className="touch max-w-full rounded-sm text-left sm:truncate hover:bg-sunken hover:shadow-[0_0_0_6px_var(--color-sunken)]"
          onClick={() => {
            setDraft(asText(record.values[field.props.key]));
          }}
        >
          {title}
        </button>
      </h1>
      <span id={hintId} className="sr-only">
        Change the {label.toLowerCase()}
      </span>
    </>
  );
}

function stageOf(meta: ReturnType<typeof useWorkspace>['meta'], record: RecordJson): { stage?: string } {
  const f = meta.flows(record.object)[0];
  const v = f !== undefined ? record.values[f.props.field] : undefined;
  return typeof v === 'string' ? { stage: v } : {};
}

/** The field panel: the stage list, then sections of fields, each value editable in place. */
function FieldPanel({
  record,
  editor,
  elements,
  drawer,
}: {
  record: RecordJson;
  editor: RecordEditor;
  elements: readonly LayoutElement[];
  drawer?: boolean;
}): ReactElement {
  const { meta } = useWorkspace();
  const calculated = meta.calculatedFields(record.object);
  const flow = meta.flows(record.object)[0];
  const at = stageOf(meta, record);
  let sections = childrenOf(elements, 'section').filter((s) => shows(s, at));
  // The drawer shows the stage list and the first section of fields.
  if (drawer === true) {
    const first = sections.find((s) => s.stage !== true);
    sections = sections.filter((s) => s.stage === true || s === first);
  }
  const rights = useRecordRights();
  return (
    <>
      {rights.locked && drawer !== true ? (
        <p role="note" className="rounded-control bg-ink/[0.04] px-2.5 py-2 text-sm text-ink-muted">
          {rights.locked.reason}, so it cannot be changed.
        </p>
      ) : null}
      {sections.map((s) => {
        if (s.stage === true)
          return flow ? (
            <section key={s.id} aria-label={s.label ?? 'Stage'} className="flex flex-col gap-0.5">
              <h2 className="px-2.5 pb-1 font-semibold text-ink">{s.label ?? 'Stage'}</h2>
              <StageList record={record} flow={flow} />
            </section>
          ) : null;
        const fields = sectionFields(meta, record.object, elements, s.id);
        if (fields.length === 0) return null;
        return (
          <section
            key={s.id}
            aria-label={s.label ?? 'Details'}
            className={cn('flex flex-col gap-0.5', drawer === true ? '' : 'border-t border-hairline pt-3 first:border-t-0 first:pt-0')}
          >
            {/* The drawer lists the fields without a heading, as one block under the stages. */}
            <h2 className={cn('px-2.5 pb-1 font-semibold text-ink', drawer === true && 'sr-only')}>{s.label ?? 'Details'}</h2>
            {fields.map((f) => (
              <InlineField
                // A new version starts a field again, except where files may still be on their way.
                key={isFileField(f.props) ? f.id : `${f.id}:${String(record.version)}`}
                record={record.id}
                field={f}
                value={record.values[f.props.key]}
                editable={canEditField(rights, f.props.key)}
                calculated={calculated.has(f.props.key)}
                onSave={editor.save}
                {...(drawer === true ? { compact: true } : {})}
              />
            ))}
          </section>
        );
      })}
    </>
  );
}

/** Tabs of blocks. In edit mode the tabs and blocks can be moved, renamed, added and removed. */
function MainArea({
  record,
  elements,
  editing,
}: {
  record: RecordJson;
  elements: readonly LayoutElement[];
  editing: boolean;
}): ReactElement {
  const { meta } = useWorkspace();
  const edit = useEditMode();
  const at = stageOf(meta, record);
  const phone = usePhone();
  const tabs = childrenOf(elements, 'tab').filter((t) => editing || shows(t, { ...at, phone }));
  const [active, setActive] = useState<string>();
  const current = tabs.find((t) => t.id === active)?.id ?? tabs[0]?.id;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  if (editing) {
    const blocks = current !== undefined ? childrenOf(elements, 'block', current) : [];
    const onDragEnd = (e: DragEndEvent): void => {
      const to = blocks.findIndex((b) => b.id === e.over?.id);
      if (e.over === null || to < 0) return;
      edit.changeLayout(moveElement(edit.layoutDraft ?? [], String(e.active.id), to));
    };
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <EditTabs active={current} onActive={setActive} />
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
            <div className="flex flex-col gap-12 pt-9">
              {blocks.map((b) => (
                <EditBlock key={b.id} element={b} object={record.object}>
                  <Block element={b} record={record} />
                </EditBlock>
              ))}
            </div>
          </SortableContext>
        </DndContext>
        {current !== undefined ? <AddBlock object={record.object} tab={current} /> : null}
      </div>
    );
  }
  if (tabs.length === 0) return <div />;
  return (
    <Tabs value={current} onValueChange={setActive} className="min-w-0">
      <TabsList
        variant="line"
        aria-label="Record sections"
        className="h-auto w-full justify-start gap-0.5 rounded-none border-b border-hairline p-0"
      >
        {tabs.map((t) => (
          <TabsTrigger
            key={t.id}
            value={t.id}
            className="h-auto flex-none rounded-none px-3 py-[9px] text-sm font-normal text-ink-muted data-active:font-semibold data-active:text-ink"
          >
            {t.label ?? 'Tab'}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((t) => (
        <TabsContent key={t.id} value={t.id} className="min-w-0 pt-3.5">
          <TabBlocks blocks={childrenOf(elements, 'block', t.id).filter((b) => shows(b, { ...at, phone }))} record={record} />
        </TabsContent>
      ))}
    </Tabs>
  );
}

/**
 * A tab's blocks as the design lays them out: figures and documents across the full width, then
 * the other blocks two to a row on a wide screen (the first a little wider), one under another below.
 */
function TabBlocks({ blocks, record }: { blocks: readonly LayoutElement[]; record: RecordJson }): ReactElement {
  const wide = (b: LayoutElement): boolean => b.block === 'highlights' || b.block === 'document' || b.block === 'lines';
  const rows: LayoutElement[][] = [];
  for (const b of blocks) {
    const last = rows.at(-1);
    if (!wide(b) && last !== undefined && last.length === 1 && last[0] !== undefined && !wide(last[0])) last.push(b);
    else rows.push([b]);
  }
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {rows.map((r) =>
        r.length === 2 ? (
          <div key={r.map((b) => b.id).join('+')} className="grid min-w-0 gap-[18px] xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            {r.map((b) => (
              <Block key={b.id} element={b} record={record} />
            ))}
          </div>
        ) : (
          r.map((b) => <Block key={b.id} element={b} record={record} />)
        ),
      )}
    </div>
  );
}

function DeleteDialog({
  record,
  open,
  onOpenChange,
  onDeleted,
}: {
  record: RecordJson;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDeleted?: () => void;
}): ReactElement {
  const { id: ws, meta } = useWorkspace();
  const navigate = useNavigate();
  const toast = useToast();
  const remove = useWrite<{ object: string; id: string; version: number }>('records.delete', { gone: (i) => i.id });
  const { api } = useSession();
  const qc = useQueryClient();
  const label = meta.object(record.object)?.props.labelSingular.toLowerCase() ?? 'record';
  return (
    <SimpleDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete this ${label}?`}
      description="It disappears from lists and searches. Its history is kept."
      actions={
        <>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Keep it
          </Button>
          <Button
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => {
              remove.mutate(
                { object: record.object, id: record.id, version: record.version },
                {
                  onSuccess: () => {
                    const name = `${label[0]?.toUpperCase() ?? ''}${label.slice(1)}`;
                    toast({
                      tone: 'neutral',
                      message: `${name} deleted`,
                      // Undo restores it: deleting raised its version by one.
                      action: {
                        label: 'Undo',
                        onClick: () => {
                          api.command(ws, 'records.restore', { object: record.object, id: record.id, version: record.version + 1 }).then(
                            () => {
                              void qc.invalidateQueries({ queryKey: [ws] });
                              toast({ tone: 'settled', message: `${name} restored` });
                            },
                            (e: unknown) => {
                              toast({ tone: 'refused', message: describeError(e) });
                            },
                          );
                        },
                      },
                    });
                    onOpenChange(false);
                    if (onDeleted) onDeleted();
                    else void navigate(`/w/${ws}/o/${record.object}`);
                  },
                },
              );
            }}
          >
            Delete {label}
          </Button>
        </>
      }
    >
      {remove.error ? <ErrorNote error={remove.error} /> : <p className="text-ink-muted">“{recordTitle(meta, record)}” will be deleted.</p>}
    </SimpleDialog>
  );
}
