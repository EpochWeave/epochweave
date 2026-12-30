import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import {
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Input,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RadioGroup,
  RadioGroupItem,
  Switch,
  cn,
} from '@ew/ui/components';
import type { LayoutElement } from '@ew/shared/contracts';
import { ArrowDown, ArrowUp, Eye, EyeOff, GripVertical, MoreHorizontal, Plus, Settings2, Smartphone, Trash2 } from 'lucide-react';
import { type ReactElement, type ReactNode } from 'react';
import { useEditMode } from '../../../shared/workspace/edit-mode';
import { useWorkspace } from '../../../shared/workspace/workspace';
import {
  addElement,
  BLOCK_LABEL,
  blockChoices,
  childrenOf,
  moveElement,
  patchElement,
  removeElement,
  reparent,
} from '../../../shared/metadata/layout';
import { flowStates, type FieldInfo } from '../../../shared/metadata/metadata';
import { RenameText } from '../../../shared/ui/rename-text';
import { blockColumns, documentTables, linesObject, linkOf } from './block-columns';

/** Drag with a pointer, or pick up with Space and move with the arrow keys. */
function useEditSensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

/** A sortable list of elements of one kind under one parent. */
export function SortableList({
  items,
  horizontal,
  children,
}: {
  items: readonly LayoutElement[];
  horizontal?: boolean;
  children: ReactNode;
}): ReactElement {
  const edit = useEditMode();
  const sensors = useEditSensors();
  const onDragEnd = (e: DragEndEvent): void => {
    const to = items.findIndex((x) => x.id === e.over?.id);
    if (e.over === null || to < 0 || e.active.id === e.over.id) return;
    edit.changeLayout(moveElement(edit.layoutDraft ?? [], String(e.active.id), to));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext
        items={items.map((i) => i.id)}
        strategy={horizontal === true ? horizontalListSortingStrategy : verticalListSortingStrategy}
      >
        {children}
      </SortableContext>
    </DndContext>
  );
}

/** One sortable item: a handle to drag (or to pick up with the keyboard) and its content. */
export function SortableItem({
  id,
  label,
  className,
  children,
  handleClassName,
}: {
  id: string;
  label: string;
  className?: string;
  handleClassName?: string;
  children: ReactNode;
}): ReactElement {
  const { setNodeRef, transform, transition, isDragging, attributes, listeners } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn('relative', isDragging && 'z-20 opacity-90 shadow-overlay', className)}
    >
      <button
        type="button"
        aria-label={`Move ${label}`}
        className={cn(
          'cursor-grab touch-none rounded p-0.5 text-ink-faint hover:bg-sunken hover:text-ink active:cursor-grabbing',
          handleClassName,
        )}
        {...attributes}
        {...listeners}
      >
        <GripVertical aria-hidden className="size-4" />
      </button>
      {children}
    </div>
  );
}

/** Move up and down by button too: dragging is never the only way. */
function MoveButtons({
  elements,
  id,
  kind,
  parent,
}: {
  elements: readonly LayoutElement[];
  id: string;
  kind: LayoutElement['kind'];
  parent?: string | undefined;
}): ReactElement {
  const edit = useEditMode();
  const list = childrenOf(elements, kind, parent);
  const at = list.findIndex((e) => e.id === id);
  return (
    <>
      <DropdownMenuItem
        disabled={at <= 0}
        onSelect={() => {
          edit.changeLayout(moveElement(elements, id, at - 1));
        }}
      >
        <ArrowUp aria-hidden />
        Move up
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={at < 0 || at >= list.length - 1}
        onSelect={() => {
          edit.changeLayout(moveElement(elements, id, at + 1));
        }}
      >
        <ArrowDown aria-hidden />
        Move down
      </DropdownMenuItem>
    </>
  );
}

/**
 * The field panel in edit mode: sections and their fields can be moved, renamed, hidden, added
 * and removed. A shared layout lists every field of the objects using it.
 */
export function EditFieldPanel({ object }: { object: string }): ReactElement {
  const { meta } = useWorkspace();
  const edit = useEditMode();
  const els = edit.layoutDraft ?? [];
  const sections = childrenOf(els, 'section');
  const users = edit.target?.kind === 'layout' ? edit.target.layout.usedBy : [object];
  const fieldsOf = new Map(users.flatMap((u) => meta.fields(u).map((f) => [f.props.key, f.props.label] as const)));
  const placed = new Set(els.filter((e) => e.kind === 'field').map((e) => e.field));
  const unplaced = [...fieldsOf].filter(([k]) => !placed.has(k) && k !== meta.titleField(object)?.props.key);
  const hasFlow = meta.flows(object).length > 0;
  return (
    <div className="flex flex-col gap-3">
      <SortableList items={sections}>
        {sections.map((s) => {
          const fields = childrenOf(els, 'field', s.id);
          return (
            <SortableItem
              key={s.id}
              id={s.id}
              label={`section ${s.label ?? ''}`}
              handleClassName="absolute left-1.5 top-2.5"
              className="rounded-xl border border-dashed border-rule-strong bg-paper pb-1.5 pl-7 pr-1.5 pt-2"
            >
              <div className="mb-1 flex items-center gap-1">
                <RenameText
                  value={s.label ?? (s.stage === true ? 'Stage' : 'Section')}
                  label={`section ${s.label ?? ''}`}
                  className="flex-1 font-semibold text-ink"
                  onRename={(v) => {
                    edit.changeLayout(patchElement(els, s.id, { label: v }));
                  }}
                />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-xs" aria-label={`More about section ${s.label ?? ''}`}>
                      <MoreHorizontal aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <MoveButtons elements={els} id={s.id} kind="section" />
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => {
                        edit.changeLayout(removeElement(els, s.id));
                      }}
                    >
                      <Trash2 aria-hidden />
                      Remove section
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              {s.stage === true ? (
                <p className="px-1 pb-1 text-xs text-ink-muted">The stages of the record, with what the next move needs.</p>
              ) : (
                <SortableList items={fields}>
                  <ul className="flex flex-col">
                    {fields.map((f) => {
                      const label = fieldsOf.get(f.field ?? '') ?? f.field ?? '';
                      return (
                        <li key={f.id}>
                          <SortableItem
                            id={f.id}
                            label={`field ${label}`}
                            className={cn(
                              'flex items-center gap-1.5 rounded-md py-0.5 pr-0.5 hover:bg-sunken',
                              f.hidden === true && 'opacity-60',
                            )}
                          >
                            <span className={cn('flex-1 truncate', f.hidden === true && 'line-through')}>{label}</span>
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              aria-label={f.hidden === true ? `Show ${label}` : `Hide ${label}`}
                              aria-pressed={f.hidden === true}
                              onClick={() => {
                                edit.changeLayout(patchElement(els, f.id, { hidden: f.hidden === true ? undefined : true }));
                              }}
                            >
                              {f.hidden === true ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                            </Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon-xs" aria-label={`More about ${label}`}>
                                  <MoreHorizontal aria-hidden />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <MoveButtons elements={els} id={f.id} kind="field" parent={s.id} />
                                {sections.filter((x) => x.id !== s.id && x.stage !== true).length > 0 ? (
                                  <DropdownMenuSub>
                                    <DropdownMenuSubTrigger>Move to section</DropdownMenuSubTrigger>
                                    <DropdownMenuSubContent>
                                      {sections
                                        .filter((x) => x.id !== s.id && x.stage !== true)
                                        .map((x) => (
                                          <DropdownMenuItem
                                            key={x.id}
                                            onSelect={() => {
                                              edit.changeLayout(reparent(els, f.id, x.id));
                                            }}
                                          >
                                            {x.label ?? 'Section'}
                                          </DropdownMenuItem>
                                        ))}
                                    </DropdownMenuSubContent>
                                  </DropdownMenuSub>
                                ) : null}
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  variant="destructive"
                                  onSelect={() => {
                                    edit.changeLayout(removeElement(els, f.id));
                                  }}
                                >
                                  <Trash2 aria-hidden />
                                  Take off the page
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </SortableItem>
                        </li>
                      );
                    })}
                  </ul>
                  {unplaced.length > 0 ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="xs" className="mt-0.5 text-thread">
                          <Plus aria-hidden />
                          Add field
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
                        {unplaced.map(([k, label]) => (
                          <DropdownMenuItem
                            key={k}
                            onSelect={() => {
                              edit.changeLayout(addElement(els, { id: `f_${k}`, kind: 'field', parent: s.id, field: k }));
                            }}
                          >
                            {label}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </SortableList>
              )}
            </SortableItem>
          );
        })}
      </SortableList>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          className="flex-1 border-dashed border-thread bg-thread-soft text-thread"
          onClick={() => {
            edit.changeLayout(addElement(els, { kind: 'section', label: 'New section' }));
          }}
        >
          <Plus aria-hidden />
          Add section
        </Button>
        {hasFlow && !sections.some((s) => s.stage === true) ? (
          <Button
            variant="outline"
            size="sm"
            className="border-dashed"
            onClick={() => {
              edit.changeLayout(moveElement(addElement(els, { id: 'stage', kind: 'section', stage: true, label: 'Stage' }), 'stage', 0));
            }}
          >
            <Plus aria-hidden />
            Stage list
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** The tabs in edit mode: drag to reorder, click the open tab's name to rename, add and remove. */
export function EditTabs({ active, onActive }: { active: string | undefined; onActive: (id: string) => void }): ReactElement {
  const edit = useEditMode();
  const els = edit.layoutDraft ?? [];
  const tabs = childrenOf(els, 'tab');
  return (
    <div className="flex flex-wrap items-end gap-1 border-b border-rule">
      <SortableList items={tabs} horizontal>
        {tabs.map((t) => (
          <SortableItem
            key={t.id}
            id={t.id}
            label={`tab ${t.label ?? ''}`}
            className={cn(
              'flex items-center gap-0.5 border-b-2 px-1 pb-1.5 pt-1',
              t.id === active ? 'border-primary-line' : 'border-transparent',
            )}
          >
            {t.id === active ? (
              <RenameText
                value={t.label ?? 'Tab'}
                label={`tab ${t.label ?? ''}`}
                className="font-semibold text-ink"
                onRename={(v) => {
                  edit.changeLayout(patchElement(els, t.id, { label: v }));
                }}
              />
            ) : (
              <button
                type="button"
                className="px-1 text-ink-muted hover:text-ink"
                onClick={() => {
                  onActive(t.id);
                }}
              >
                {t.label ?? 'Tab'}
              </button>
            )}
            {t.id === active && tabs.length > 1 ? (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove tab ${t.label ?? ''} and its blocks`}
                onClick={() => {
                  edit.changeLayout(removeElement(els, t.id));
                  onActive(tabs.find((x) => x.id !== t.id)?.id ?? '');
                }}
              >
                <Trash2 aria-hidden />
              </Button>
            ) : null}
          </SortableItem>
        ))}
      </SortableList>
      <Button
        variant="ghost"
        size="sm"
        className="mb-1 text-thread"
        onClick={() => {
          const next = addElement(els, { kind: 'tab', label: 'New tab' });
          edit.changeLayout(next);
          const id = next.at(-1)?.id;
          if (id !== undefined) onActive(id);
        }}
      >
        <Plus aria-hidden />
        Tab
      </Button>
    </div>
  );
}

/** A block in edit mode: an outline, a toolbar (move, settings, phones, remove) and its settings in a popover. */
export function EditBlock({ element, object, children }: { element: LayoutElement; object: string; children: ReactNode }): ReactElement {
  const edit = useEditMode();
  const els = edit.layoutDraft ?? [];
  const name = element.label ?? BLOCK_LABEL[element.block ?? 'timeline'];
  const { setNodeRef, transform, transition, isDragging, attributes, listeners } = useSortable({ id: element.id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'group/block relative rounded-xl outline-dashed outline-[1.5px] outline-offset-[6px] outline-rule-strong hover:outline-primary-line',
        element.hidden === true && 'opacity-50',
        isDragging && 'z-20',
      )}
    >
      <div
        role="toolbar"
        aria-label={`${name} block`}
        className="absolute -top-[2.1rem] right-0 z-10 flex items-center gap-0.5 rounded-lg bg-night p-0.5 text-night-ink shadow-overlay"
      >
        <span className="px-2 text-xs font-semibold text-night-accent">{name}</span>
        <button
          type="button"
          aria-label={`Move ${name}`}
          className="grid size-7 cursor-grab touch-none place-items-center rounded-md hover:bg-night-raised"
          {...attributes}
          {...listeners}
        >
          <GripVertical aria-hidden className="size-4" />
        </button>
        <BlockSettings element={element} object={object} />
        <button
          type="button"
          aria-label={element.phone === false ? `Show ${name} on phones` : `Hide ${name} on phones`}
          aria-pressed={element.phone === false}
          className={cn('grid size-7 place-items-center rounded-md hover:bg-night-raised', element.phone === false && 'text-night-muted')}
          onClick={() => {
            edit.changeLayout(patchElement(els, element.id, { phone: element.phone === false ? undefined : false }));
          }}
        >
          <Smartphone aria-hidden className="size-4" />
        </button>
        <button
          type="button"
          aria-label={`Remove ${name}`}
          className="grid size-7 place-items-center rounded-md text-refused-soft hover:bg-night-raised"
          onClick={() => {
            edit.changeLayout(removeElement(els, element.id));
          }}
        >
          <Trash2 aria-hidden className="size-4" />
        </button>
      </div>
      <div className="pointer-events-none select-none" inert>
        {children}
      </div>
    </div>
  );
}

/** Tables a document has room for. */
const MOST_TABLES = 5;

/** Fields a block shows, ticked one by one; one just ticked comes last. */
function FieldTicks({
  legend,
  fields,
  chosen,
  most,
  least = 0,
  onChange,
}: {
  legend: string;
  fields: readonly FieldInfo[];
  chosen: readonly string[];
  most: number;
  least?: number;
  onChange: (keys: string[]) => void;
}): ReactElement | null {
  if (fields.length === 0) return null;
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {fields.map(({ id, props: { key, label } }) => {
        const on = chosen.includes(key);
        return (
          <label key={id} className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={on}
              disabled={on ? chosen.length <= least : chosen.length >= most}
              onCheckedChange={(v) => {
                onChange(v === true ? [...chosen, key] : chosen.filter((k) => k !== key));
              }}
            />
            {label}
          </label>
        );
      })}
    </fieldset>
  );
}

/** What a table or a document holds: which of the record's lines, their columns, and the record's own fields around them. */
function TableSettings({
  element,
  object,
  set,
}: {
  element: LayoutElement;
  object: string;
  set: (patch: Partial<LayoutElement>) => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const related = element.block === 'related';
  const kids = related ? [] : meta.children(object);
  const listed = related ? element.object : linesObject(meta, object, element)?.object.props.key;
  const link = related
    ? linkOf(meta, element.object ?? '', object, element.via)?.props.key
    : kids.find((k) => k.object.props.key === listed)?.via.props.key;
  const columnsOf = (of: string, via: string | undefined): FieldInfo[] =>
    meta.fields(of).filter((f) => f.props.key !== via && f.props.type !== 'json');
  const tables = element.block === 'document' ? documentTables(meta, object, element) : [];
  // Columns nobody chose stay unchosen, so that a field added later shows too.
  const kept = tables.map(({ object: key }, i) => ({
    object: key,
    columns: i === 0 ? element.columns : element.tables?.find((t) => t.object === key)?.columns,
  }));
  // The first table is the block's own; those under it are in `tables`. Taking the first away moves the next up.
  const list = (next: readonly { readonly object: string; readonly columns?: readonly string[] | undefined }[]): void => {
    const [first, ...more] = next.map((t) => ({ object: t.object, ...(t.columns !== undefined ? { columns: [...t.columns] } : {}) }));
    set({ object: first?.object, columns: first?.columns, tables: more.length > 0 ? more : undefined });
  };
  const own = meta.fields(object).filter((f) => f.props.type !== 'json');
  return (
    <>
      {element.block === 'document' && kids.length > 1 ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm font-medium">Lines shown</legend>
          {kids.map((k) => {
            const key = k.object.props.key;
            const on = tables.some((t) => t.object === key);
            return (
              <label key={k.object.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={on}
                  disabled={on ? tables.length === 1 : tables.length >= MOST_TABLES}
                  onCheckedChange={(v) => {
                    list(v === true ? [...kept, { object: key }] : kept.filter((t) => t.object !== key));
                  }}
                />
                {k.object.props.labelPlural}
              </label>
            );
          })}
        </fieldset>
      ) : kids.length > 1 ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm font-medium">Lines shown</legend>
          <RadioGroup
            value={listed ?? ''}
            onValueChange={(v) => {
              set({ object: v, columns: undefined });
            }}
          >
            {kids.map((k) => (
              <label key={k.object.id} className="flex items-center gap-2 text-sm">
                <RadioGroupItem value={k.object.props.key} />
                {k.object.props.labelPlural}
              </label>
            ))}
          </RadioGroup>
        </fieldset>
      ) : null}
      {tables.map((t) => (
        <FieldTicks
          key={t.object}
          legend={tables.length > 1 ? `Columns of ${t.title.toLowerCase()}` : 'Columns'}
          fields={columnsOf(t.object, t.via)}
          chosen={t.columns}
          least={1}
          most={12}
          onChange={(keys) => {
            list(kept.map((x) => (x.object === t.object ? { ...x, columns: keys } : x)));
          }}
        />
      ))}
      {element.block === 'document' ? null : (
        <FieldTicks
          legend={related ? 'Columns (up to four)' : 'Columns'}
          fields={columnsOf(listed ?? '', link)}
          chosen={(blockColumns(meta, object, element)?.columns ?? []).map((f) => f.props.key)}
          least={1}
          most={related ? 4 : 12}
          onChange={(keys) => {
            set({ columns: keys });
          }}
        />
      )}
      {element.block === 'document' ? (
        <FieldTicks
          legend="At the top"
          fields={own}
          chosen={element.fields ?? []}
          most={12}
          onChange={(keys) => {
            set({ fields: keys });
          }}
        />
      ) : null}
      {related ? null : (
        <FieldTicks
          legend="Totals under the lines"
          fields={own.filter((f) => f.props.type === 'money')}
          chosen={element.totals ?? []}
          most={6}
          onChange={(keys) => {
            set({ totals: keys });
          }}
        />
      )}
    </>
  );
}

/** Where a block shows (stages, drawer, phones) and what it holds, next to the block. */
function BlockSettings({ element, object }: { element: LayoutElement; object: string }): ReactElement {
  const { meta } = useWorkspace();
  const edit = useEditMode();
  const els = edit.layoutDraft ?? [];
  const set = (patch: Partial<LayoutElement>): void => {
    edit.changeLayout(patchElement(els, element.id, patch));
  };
  const flow = meta.flows(object)[0];
  const stages = flow ? flowStates(flow) : [];
  const chosen = element.showWhen?.stages ?? [];
  const name = element.label ?? BLOCK_LABEL[element.block ?? 'timeline'];
  const figureFields = meta
    .fields(object)
    .filter((f) => ['money', 'integer', 'decimal', 'date', 'select', 'status'].includes(f.props.type));
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Settings of ${name}`}
          className="grid size-7 place-items-center rounded-md hover:bg-night-raised"
        >
          <Settings2 aria-hidden className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex max-h-(--radix-popover-content-available-height) w-80 flex-col gap-4 overflow-y-auto">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`title-${element.id}`}>Title</Label>
          <Input
            id={`title-${element.id}`}
            defaultValue={element.label ?? ''}
            placeholder={BLOCK_LABEL[element.block ?? 'timeline']}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v !== (element.label ?? '')) set({ label: v === '' ? undefined : v });
            }}
          />
        </div>
        {element.block === 'highlights' ? (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-sm font-medium">Figures (up to four)</legend>
            {figureFields.map((f) => {
              const on = (element.figures ?? []).some((x) => x.field === f.props.key);
              const full = (element.figures ?? []).length >= 4;
              return (
                <label key={f.id} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={on}
                    disabled={!on && full}
                    onCheckedChange={(v) => {
                      const figs = element.figures ?? [];
                      set({
                        figures:
                          v === true ? [...figs, { id: f.props.key, field: f.props.key }] : figs.filter((x) => x.field !== f.props.key),
                      });
                    }}
                  />
                  {f.props.label}
                </label>
              );
            })}
          </fieldset>
        ) : null}
        {element.block === 'related' ? (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-sm font-medium">Records shown</legend>
            <RadioGroup
              value={element.object !== undefined ? `${element.object}|${element.via ?? ''}` : ''}
              onValueChange={(v) => {
                const [o = '', via = ''] = v.split('|');
                set({ object: o, via, columns: undefined });
              }}
            >
              {meta.linking(object).map((l) => {
                const v = `${l.object.props.key}|${l.via.props.key}`;
                return (
                  <label key={v} className="flex items-center gap-2 text-sm">
                    <RadioGroupItem value={v} />
                    {l.object.props.labelPlural} <span className="text-ink-muted">by {l.via.props.label}</span>
                  </label>
                );
              })}
            </RadioGroup>
          </fieldset>
        ) : null}
        {element.block === 'related' || element.block === 'lines' || element.block === 'document' ? (
          <TableSettings element={element} object={object} set={set} />
        ) : null}
        {stages.length > 0 ? (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-sm font-medium">Show in these stages</legend>
            <p className="text-xs text-ink-muted">None ticked: every stage.</p>
            {stages.map((st) => (
              <label key={st.key} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={chosen.includes(st.key)}
                  onCheckedChange={(v) => {
                    const next = v === true ? [...chosen, st.key] : chosen.filter((x) => x !== st.key);
                    set({ showWhen: next.length > 0 ? { stages: next } : undefined });
                  }}
                />
                {st.label}
              </label>
            ))}
          </fieldset>
        ) : null}
        <div className="flex flex-col gap-2 text-sm">
          <label className="flex items-center justify-between gap-3">
            In the preview drawer
            <Switch
              checked={element.drawer !== false}
              onCheckedChange={(v) => {
                set({ drawer: v ? undefined : false });
              }}
            />
          </label>
          <label className="flex items-center justify-between gap-3">
            On phones
            <Switch
              checked={element.phone !== false}
              onCheckedChange={(v) => {
                set({ phone: v ? undefined : false });
              }}
            />
          </label>
          <label className="flex items-center justify-between gap-3">
            Hidden for now
            <Switch
              checked={element.hidden === true}
              onCheckedChange={(v) => {
                set({ hidden: v ? true : undefined });
              }}
            />
          </label>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Add a block to the open tab: the blocks that make sense for this object. */
export function AddBlock({ object, tab }: { object: string; tab: string }): ReactElement {
  const { meta } = useWorkspace();
  const edit = useEditMode();
  const els = edit.layoutDraft ?? [];
  const choices = blockChoices(meta, object);
  // Records to choose between: those that link here, and the record's lines where it has more than one kind.
  const kids = meta.children(object);
  const offered = (b: LayoutElement['block']): typeof kids => (b === 'related' ? meta.linking(object) : b === 'lines' ? kids : []);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="h-11 w-full border-dashed border-thread bg-thread-soft text-thread">
          <Plus aria-hidden />
          Add block
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="w-64">
        <DropdownMenuLabel>Blocks</DropdownMenuLabel>
        {choices.map((b) =>
          b === 'related' || (b === 'lines' && kids.length > 1) ? (
            <DropdownMenuSub key={b}>
              <DropdownMenuSubTrigger>{BLOCK_LABEL[b]}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {offered(b).map((l) => (
                  <DropdownMenuItem
                    key={`${l.object.id}:${l.via.id}`}
                    onSelect={() => {
                      edit.changeLayout(
                        addElement(els, {
                          kind: 'block',
                          parent: tab,
                          block: b,
                          object: l.object.props.key,
                          ...(b === 'related' ? { via: l.via.props.key } : {}),
                          label: l.object.props.labelPlural,
                        }),
                      );
                    }}
                  >
                    {l.object.props.labelPlural}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : (
            <DropdownMenuItem
              key={b}
              onSelect={() => {
                const money = meta
                  .fields(object)
                  .filter((f) => f.props.type === 'money')
                  .slice(0, 3);
                edit.changeLayout(
                  addElement(els, {
                    kind: 'block',
                    parent: tab,
                    block: b,
                    ...(b === 'highlights' ? { figures: money.map((f) => ({ id: f.props.key, field: f.props.key })) } : {}),
                  }),
                );
              }}
            >
              {BLOCK_LABEL[b]}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
