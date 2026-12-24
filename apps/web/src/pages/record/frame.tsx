import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Button, Input, SimpleDialog, Tabs, TabsContent, TabsList, TabsTrigger, cn, useToast } from '@ew/ui/components';
import type { LayoutElement } from '@ew/shared/contracts';
import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react';
import { useId, useState, type ReactElement } from 'react';
import { Link, useNavigate } from 'react-router';
import { useEditMode } from '../../app/edit-mode';
import { ErrorNote } from '../../app/ui';
import { useWorkspace, useWrite } from '../../app/workspace';
import { childrenOf, layoutFor, moveElement, pictureKind, sectionFields, shows, type PageLayout } from '../../domain/layout';
import { asText, type RecordJson } from '../../domain/values';
import { RecordAvatar } from '../../views/option-mark';
import { recordTitle } from '../records';
import { RecordActions } from './actions';
import { Block } from './blocks';
import { AddBlock, EditBlock, EditFieldPanel, EditTabs } from './edit';
import { InlineField } from './inline-field';
import { RecordRightsProvider, useRecordEditor, useRecordRights, useRightsFor, type RecordEditor } from './use-record';
import { StageList } from './stage';
import { ShareDialog } from './share';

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
}: {
  loaded: RecordJson;
  variant?: 'page' | 'drawer';
  onClose?: () => void;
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
  return (
    <RecordRightsProvider value={rights}>
      <div className={cn('flex min-h-0 flex-1 flex-col', page ? '' : 'h-full')}>
        <header className={cn('flex flex-col gap-1.5 border-b border-rule', page ? 'px-6 pb-3 pt-2.5' : 'px-5 pb-3 pr-12 pt-3')}>
          <div className="flex min-h-7 items-center gap-2 text-sm text-ink-muted">
            {page ? (
              <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5">
                <Link to={`/w/${ws}/o/${record.object}`} className="hover:text-ink hover:underline">
                  {o?.props.labelPlural}
                </Link>
                <span aria-hidden>/</span>
                <span className="truncate text-ink">{title}</span>
              </nav>
            ) : (
              <span className="flex-1">{o?.props.labelSingular} preview</span>
            )}
            {page && pos !== undefined ? (
              <span className="flex items-center gap-1">
                <span className="ew-figures mr-1 text-xs">
                  {pos.at} of {pos.total}
                </span>
                <Button
                  asChild={pos.prev !== undefined}
                  variant="outline"
                  size="icon-xs"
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
            ) : null}
            {!page ? (
              <Button asChild variant="outline" size="sm">
                <Link to={`/w/${ws}/o/${record.object}/${record.id}`}>
                  <Maximize2 aria-hidden />
                  Open page
                </Link>
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
            <div className="flex min-w-0 flex-[1_1_16rem] items-center gap-3">
              {picture !== undefined ? (
                <RecordAvatar
                  name={title}
                  kind={picture}
                  src={picField !== undefined ? (record.values[picField] as string | undefined) : undefined}
                  size={page ? 'lg' : 'md'}
                />
              ) : null}
              <TitleHeading record={record} title={title} editor={editor} size={page ? 'text-2xl' : 'text-xl'} />
            </div>
            <RecordActions
              record={record}
              actions={actions}
              size={page ? 'default' : 'sm'}
              onChanged={editor.replace}
              canChange={rights.update}
              onShare={
                rights.update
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
          </div>
        </header>
        {page ? (
          <div className="grid min-h-0 flex-1 gap-x-8 gap-y-6 px-6 py-5 lg:grid-cols-[minmax(17rem,21rem)_minmax(0,1fr)]">
            <aside aria-label="Details" className="flex min-w-0 flex-col gap-5">
              {editing ? <EditFieldPanel object={record.object} /> : <FieldPanel record={record} editor={editor} elements={elements} />}
            </aside>
            <MainArea record={record} elements={elements} editing={editing} />
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
            <FieldPanel record={record} editor={editor} elements={elements} drawer />
            {childrenOf(elements, 'block')
              .filter(
                (b) =>
                  b.drawer !== false &&
                  shows(b, { drawer: true, ...stageOf(meta, record) }) &&
                  (b.block === 'highlights' || b.block === 'timeline'),
              )
              .slice(0, 2)
              .map((b) => (
                <Block key={b.id} element={b} record={record} compact />
              ))}
          </div>
        )}
        {sharing ? (
          <ShareDialog
            record={record}
            onClose={() => {
              setSharing(false);
            }}
          />
        ) : null}
        <DeleteDialog
          record={record}
          open={deleting}
          onOpenChange={setDeleting}
          {...(onClose !== undefined ? { onDeleted: onClose } : {})}
        />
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
  const heading = cn('min-w-0 truncate font-semibold tracking-tight text-ink', size);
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
              setDraft(undefined);
              setError(undefined);
            }
          }}
        />
        {error !== undefined ? (
          <p role="alert" className="text-sm text-refused">
            {error}
          </p>
        ) : null}
      </div>
    );
  // The heading keeps the record's name; the button says how to change it as a description.
  return (
    <>
      <h1 className={heading}>
        <button
          type="button"
          aria-describedby={hintId}
          className="-mx-1.5 max-w-full truncate rounded-md px-1.5 text-left hover:bg-sunken"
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
  const editable = useRecordRights().update;
  return (
    <>
      {sections.map((s) => {
        if (s.stage === true)
          return flow ? (
            <section key={s.id} aria-label={s.label ?? 'Stage'} className="flex flex-col gap-1.5">
              <h2 className="px-2.5 text-sm font-semibold text-ink">{s.label ?? 'Stage'}</h2>
              <StageList record={record} flow={flow} />
            </section>
          ) : null;
        const fields = sectionFields(meta, record.object, elements, s.id);
        if (fields.length === 0) return null;
        return (
          <section
            key={s.id}
            aria-label={s.label ?? 'Details'}
            className="flex flex-col gap-0.5 border-t border-rule pt-4 first:border-t-0 first:pt-0"
          >
            <h2 className="px-2.5 pb-1 text-sm font-semibold text-ink">{s.label ?? 'Details'}</h2>
            {fields.map((f) => (
              <InlineField
                key={`${f.id}:${String(record.version)}`}
                field={f}
                value={record.values[f.props.key]}
                editable={editable}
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
  const phone = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 640px)').matches;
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
      <TabsList variant="line" aria-label="Record sections" className="w-full justify-start border-b border-rule">
        {tabs.map((t) => (
          <TabsTrigger key={t.id} value={t.id} className="flex-none pointer-coarse:min-h-10 pointer-coarse:px-3">
            {t.label ?? 'Tab'}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((t) => (
        <TabsContent key={t.id} value={t.id} className="flex min-w-0 flex-col gap-6 pt-4">
          {childrenOf(elements, 'block', t.id)
            .filter((b) => shows(b, { ...at, phone }))
            .map((b) => (
              <Block key={b.id} element={b} record={record} />
            ))}
        </TabsContent>
      ))}
    </Tabs>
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
  const remove = useWrite<{ object: string; id: string; version: number }>('records.delete');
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
                    toast({ tone: 'neutral', message: `${label[0]?.toUpperCase() ?? ''}${label.slice(1)} deleted` });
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
