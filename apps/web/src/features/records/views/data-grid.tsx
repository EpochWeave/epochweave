import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  TextSkeleton,
  cn,
  notify,
} from '@ew/ui/components';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, EyeOff, GripVertical, Pencil } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { describeError } from '../../../shared/api/client';
import { usePhone } from '../../../shared/ui/phone';
import { useRead, useWorkspace, useWrite } from '../../../shared/workspace/workspace';
import { isFileField } from '../../../shared/format/files';
import { NUMERIC, type FieldInfo } from '../../../shared/metadata/metadata';
import { useFileLinks } from '../fields/files';
import { displayValue, fromDraft, toDraft, type Draft, type RecordJson } from '../../../shared/format/values';
import { FieldInput } from '../fields/field-input';
import type { ViewColumn, ViewState } from './view-model';
import { CellValue } from './cell-value';
import { OptionMark } from '../../../shared/ui/option-mark';
import { RecordCards } from './record-cards';
import { CardsLoading, GridRowsLoading } from './view-loading';

const DEFAULT_WIDTH = 180;
/** Placeholder rows: about a screen at first, a few below what is already there. */
const FIRST_ROWS = 10;
const MORE_ROWS = 3;
/** Field types edited by choosing, which save as soon as a choice is made. */
const PICKED = new Set(['select', 'multiSelect', 'boolean', 'relation', 'date']);

interface Cell {
  readonly row: number;
  readonly col: number;
}

interface TransitionOption {
  readonly field: string;
  readonly event: string;
  readonly label?: string;
  readonly to: string;
  readonly allowed: boolean;
  readonly reasons: readonly string[];
}

/** The status of a record: its moves are a menu; blocked ones say why. */
function StatusCell({ record, field, text }: { record: RecordJson; field: FieldInfo; text: string }): ReactElement {
  const [open, setOpen] = useState(false);
  const options = useRead<TransitionOption[]>('records.transitions', { object: record.object, id: record.id }, { enabled: open });
  const move = useWrite<{ object: string; id: string; version: number; event: string; field: string }>('records.transition');
  const label = (to: string): string => field.props.options?.find((o) => o.id === to)?.label ?? to;
  const moves = (options.data ?? []).filter((m) => m.field === field.props.key);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="group/status inline-flex h-full w-full items-center justify-between gap-1 truncate text-left"
          aria-label={`${field.props.label}: ${text || 'empty'}. Change`}
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            {text !== '' ? <OptionMark color={field.props.options?.find((o) => o.id === record.values[field.props.key])?.color} /> : null}
            <span className="truncate">{text}</span>
          </span>
          <ChevronDown
            className="size-3 shrink-0 text-muted-foreground opacity-0 group-hover/status:opacity-100 group-focus-visible/status:opacity-100"
            aria-hidden
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>Move to</DropdownMenuLabel>
        {options.isLoading ? (
          <div role="status" className="flex flex-col gap-2 px-2 py-1.5">
            <span className="sr-only">Loading</span>
            <TextSkeleton className="w-24" />
            <TextSkeleton className="w-32" />
          </div>
        ) : null}
        {options.data && moves.length === 0 ? <p className="px-2 py-1.5 text-muted-foreground">No moves from here.</p> : null}
        {moves.map((m) => (
          <DropdownMenuItem
            key={m.event}
            disabled={!m.allowed}
            className="flex-col items-start"
            onSelect={() => {
              move.mutate(
                { object: record.object, id: record.id, version: record.version, event: m.event, field: m.field },
                {
                  onSuccess: () => {
                    notify({ tone: 'settled', message: `Moved to ${label(m.to)}` });
                  },
                  onError: (e) => {
                    notify({ tone: 'refused', message: describeError(e) });
                  },
                },
              );
            }}
          >
            <span>{m.label ?? label(m.to)}</span>
            {!m.allowed && m.reasons.length > 0 ? <span className="text-xs text-muted-foreground">{m.reasons.join(' ')}</span> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A header you can drag to reorder, with a menu and a resize handle. */
function HeaderCell({
  field,
  sort,
  width,
  first,
  onSort,
  onHide,
  onEdit,
  onResize,
}: {
  field: FieldInfo;
  sort: 'asc' | 'desc' | undefined;
  width: number;
  first: boolean;
  onSort: (d: 'asc' | 'desc') => void;
  onHide: () => void;
  onEdit?: (() => void) | undefined;
  /** Live width while dragging; `done` when the drag or key press ends. */
  onResize: (width: number, done: boolean) => void;
}): ReactElement {
  const [resizing, setResizing] = useState(false);
  const startResize = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = width;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    setResizing(true);
    const clamp = (w: number): number => Math.round(Math.max(80, Math.min(800, w)));
    const moveTo = (ev: PointerEvent): void => {
      onResize(clamp(startWidth + ev.clientX - startX), false);
    };
    const end = (ev: PointerEvent): void => {
      target.removeEventListener('pointermove', moveTo);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
      setResizing(false);
      onResize(clamp(startWidth + ev.clientX - startX), true);
    };
    target.addEventListener('pointermove', moveTo);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  };
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: field.props.key, disabled: first });
  return (
    <th
      ref={setNodeRef}
      scope="col"
      aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined}
      style={{ width, transform: CSS.Translate.toString(transform), transition, zIndex: isDragging ? 2 : undefined }}
      className={cn(
        'group relative h-10 border-y border-hairline bg-head-band p-0 text-left text-xs font-medium text-ink-muted',
        // The name column stays put when a narrow screen scrolls the others sideways.
        first && 'sticky left-10 z-20 shadow-[1px_0_0_var(--color-rule)]',
        isDragging && 'opacity-80',
      )}
    >
      <div className="flex h-full items-center">
        {!first ? (
          <button
            type="button"
            aria-label={`Move column ${field.props.label}`}
            className="cursor-grab px-1 text-muted-foreground/60 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            {...attributes}
            {...listeners}
          >
            <GripVertical className="size-3.5" aria-hidden />
          </button>
        ) : (
          <span className="w-2" />
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(
                'inline-flex h-full min-w-0 flex-1 items-center gap-1 px-1 text-xs hover:text-foreground',
                NUMERIC.has(field.props.type) && 'justify-end pr-2',
              )}
            >
              <span className="truncate">{field.props.label}</span>
              {sort === 'asc' ? (
                <ArrowUp className="size-3 shrink-0" aria-hidden />
              ) : sort === 'desc' ? (
                <ArrowDown className="size-3 shrink-0" aria-hidden />
              ) : null}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem
              onSelect={() => {
                onSort('asc');
              }}
            >
              <ArrowUp aria-hidden />
              Sort ascending
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                onSort('desc');
              }}
            >
              <ArrowDown aria-hidden />
              Sort descending
            </DropdownMenuItem>
            {!first ? (
              <DropdownMenuItem onSelect={onHide}>
                <EyeOff aria-hidden />
                Hide column
              </DropdownMenuItem>
            ) : null}
            {onEdit ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={onEdit}>
                  <Pencil aria-hidden />
                  Edit field
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-valuenow={width}
        aria-valuemin={80}
        aria-valuemax={800}
        aria-label={`Width of ${field.props.label}`}
        onPointerDown={startResize}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowRight' ? 16 : e.key === 'ArrowLeft' ? -16 : 0;
          if (step !== 0) {
            e.preventDefault();
            e.stopPropagation();
            onResize(Math.max(80, Math.min(800, width + step)), true);
          }
        }}
        className={cn(
          'absolute top-0 right-0 h-full w-1.5 cursor-col-resize touch-none select-none hover:bg-primary/40 focus-visible:bg-primary',
          resizing && 'bg-primary',
        )}
      />
    </th>
  );
}

/** A cell being edited: the field's own control; Enter or leaving saves, Escape cancels. */
function CellEditor({
  field,
  record,
  seed,
  onDone,
}: {
  field: FieldInfo;
  record: RecordJson;
  /** The character that started editing; it replaces the value. */
  seed?: string;
  onDone: (moved?: 'down' | 'right') => void;
}): ReactElement {
  const update = useWrite<{ object: string; id: string; version: number; values: Record<string, unknown> }>('records.update');
  const [draft, setDraft] = useState<Draft>(() => {
    const d = toDraft(field.props, record.values[field.props.key]);
    if (seed === undefined) return d;
    return typeof d === 'object' && 'amount' in d ? { ...d, amount: seed } : seed;
  });
  const saved = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  // Editing starts in the field's control, with the text selected unless typing started it.
  useEffect(() => {
    const control = box.current?.querySelector<HTMLElement>('input, textarea, button, [role=combobox]');
    control?.focus();
    if (seed === undefined && control instanceof HTMLInputElement && control.type !== 'checkbox') control.select();
  }, [seed]);
  const commit = (d: Draft, moved?: 'down' | 'right'): void => {
    if (saved.current) return;
    saved.current = true;
    const r = fromDraft(field.props, d);
    if (!r.ok) {
      notify({ tone: 'refused', message: `${field.props.label}: ${r.error}` });
      onDone();
      return;
    }
    if (JSON.stringify(r.value ?? null) === JSON.stringify(record.values[field.props.key] ?? null)) {
      onDone(moved);
      return;
    }
    update.mutate(
      { object: record.object, id: record.id, version: record.version, values: { [field.props.key]: r.value } },
      {
        onError: (e) => {
          notify({ tone: 'refused', message: describeError(e) });
        },
      },
    );
    onDone(moved);
  };
  return (
    <div
      ref={box}
      className="flex h-full items-center bg-card px-1 ring-2 ring-primary ring-inset [&_input]:h-6 [&_input]:border-0 [&_input]:shadow-none"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          saved.current = true;
          onDone();
        } else if (e.key === 'Enter' && field.props.type !== 'longText' && field.props.type !== 'json') {
          e.preventDefault();
          e.stopPropagation();
          commit(draft, 'down');
        } else if (e.key === 'Tab') {
          e.preventDefault();
          e.stopPropagation();
          commit(draft, 'right');
        }
      }}
      onBlur={(e) => {
        // Leaving the cell saves; moving into the control's own popup does not.
        if (
          !e.currentTarget.contains(e.relatedTarget) &&
          !(e.relatedTarget instanceof HTMLElement && e.relatedTarget.closest('[data-radix-popper-content-wrapper]'))
        )
          commit(draft);
      }}
    >
      <FieldInput
        field={field}
        value={draft}
        control={{ id: `edit-${record.id}-${field.props.key}`, 'aria-label': field.props.label }}
        onChange={(d) => {
          setDraft(d);
          if (PICKED.has(field.props.type) && field.props.type !== 'multiSelect') commit(d);
        }}
      />
    </div>
  );
}

export interface DataGridProps {
  readonly object: string;
  readonly state: ViewState;
  readonly onStateChange: (s: ViewState) => void;
  readonly rows: readonly RecordJson[];
  readonly total: number | undefined;
  readonly loading: boolean;
  readonly hasMore: boolean;
  readonly onLoadMore: () => void;
  readonly relationTitle: (id: string) => string | undefined;
  /** Opening a record: the list's side panel. Without it the record's page opens. */
  readonly onOpen?: ((id: string) => void) | undefined;
  /** The record open in the side panel, marked in its row. */
  readonly openId?: string | undefined;
}

/** Records as an editable grid: arrow keys move, Enter or typing edits, Escape cancels. */
/** A cell that stays put while the row scrolls under it needs the row's own background. */
const stuck = (picked: boolean): string => (picked ? 'bg-row-open' : 'bg-paper group-hover/row:bg-sunken');

export function DataGrid({
  object,
  state,
  onStateChange,
  rows,
  total,
  loading,
  hasMore,
  onLoadMore,
  relationTitle,
  onOpen,
  openId,
}: DataGridProps): ReactElement {
  const { id: ws, meta, settings, can } = useWorkspace();
  const navigate = useNavigate();
  const remove = useWrite<{ object: string; id: string; version: number }>('records.delete', { gone: (i) => i.id });
  const visible = state.columns.filter((c) => c.hidden !== true && meta.field(object, c.field) !== undefined);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState<Cell>();
  const [editing, setEditing] = useState<Cell & { seed?: string }>();
  const [confirm, setConfirm] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const gridRef = useRef<HTMLDivElement>(null);
  const ctx = { timeZone: settings.timeZone, relationTitle };
  const sortOf = (k: string): 'asc' | 'desc' | undefined => state.sorts.find((x) => x.field === k)?.direction;

  // Widths while a column is being resized; stored in the view when the drag ends.
  const [live, setLive] = useState<{ field: string; width: number }>();
  const widthOf = (c: ViewColumn, i: number): number =>
    live?.field === c.field ? live.width : (c.width ?? (i === 0 ? 240 : DEFAULT_WIDTH));
  const resize = (fieldKey: string, width: number, done: boolean): void => {
    if (!done) {
      setLive({ field: fieldKey, width });
      return;
    }
    setLive(undefined);
    onStateChange({ ...state, columns: state.columns.map((c): ViewColumn => (c.field === fieldKey ? { ...c, width } : c)) });
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (e: DragEndEvent): void => {
    const from = state.columns.findIndex((c) => c.field === e.active.id);
    const to = state.columns.findIndex((c) => c.field === e.over?.id);
    if (from < 1 || to < 1 || from === to) return;
    const next = [...state.columns];
    const [moved] = next.splice(from, 1);
    if (moved) next.splice(to, 0, moved);
    onStateChange({ ...state, columns: next });
  };

  // Rows in groups when the view groups them.
  const groupField = state.groupBy !== undefined ? meta.field(object, state.groupBy) : undefined;
  const groups = useMemo(() => {
    if (!groupField) return [{ key: '', label: '', rows: rows.map((r, i) => ({ r, i })) }];
    const order = [...(groupField.props.options ?? []).map((o) => o.id), null];
    const indexed = rows.map((r, i) => ({ r, i }));
    return order
      .map((key) => ({
        key: key ?? '∅',
        label: key === null ? 'No value' : (groupField.props.options?.find((o) => o.id === key)?.label ?? key),
        rows: indexed.filter(({ r }) => (r.values[groupField.props.key] ?? null) === key),
      }))
      .filter((g) => g.rows.length > 0);
  }, [groupField, rows]);

  const pictures = visible.some((c) => meta.field(object, c.field)?.props.type === 'image');
  const links = useFileLinks(
    object,
    rows.map((r) => r.id),
    pictures,
  );
  const fieldAt = (col: number): FieldInfo | undefined => {
    const c = visible[col];
    return c ? meta.field(object, c.field) : undefined;
  };
  const editable = (col: number): boolean => {
    const f = fieldAt(col);
    return f !== undefined && f.props.readOnly !== true && f.props.type !== 'status' && !isFileField(f.props);
  };
  const move = (row: number, col: number): void => {
    const r = Math.max(0, Math.min(rows.length - 1, row));
    const c = Math.max(0, Math.min(visible.length - 1, col));
    setActive({ row: r, col: c });
    requestAnimationFrame(() => {
      gridRef.current?.querySelector<HTMLElement>(`[data-cell="${String(r)}:${String(c)}"]`)?.focus();
    });
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (editing || !active) return;
    const { row, col } = active;
    const go: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] };
    const d = go[e.key];
    if (d) {
      e.preventDefault();
      move(row + d[0], col + d[1]);
    } else if (e.key === 'Tab') {
      if (col < visible.length - 1) {
        e.preventDefault();
        move(row, col + 1);
      }
    } else if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault();
      if (col === 0 && e.key === 'Enter' && !e.shiftKey) {
        const r = rows[row];
        if (r) void navigate(`/w/${ws}/o/${object}/${r.id}`);
      } else if (editable(col)) setEditing(active);
    } else if (
      e.key.length === 1 &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      editable(col) &&
      !PICKED.has(fieldAt(col)?.props.type ?? '')
    ) {
      // Typing over a cell replaces its value, as in a spreadsheet.
      e.preventDefault();
      setEditing({ ...active, seed: e.key });
    }
  };

  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const deleteSelected = async (): Promise<void> => {
    const chosen = rows.filter((r) => selected.has(r.id));
    const results = await Promise.allSettled(chosen.map((r) => remove.mutateAsync({ object, id: r.id, version: r.version })));
    const failed = results.filter((r) => r.status === 'rejected').length;
    setSelected(new Set());
    notify(
      failed === 0
        ? { tone: 'neutral', message: `${String(chosen.length)} deleted` }
        : { tone: 'refused', message: `${String(failed)} of ${String(chosen.length)} could not be deleted` },
    );
  };
  const o = meta.object(object);
  const phone = usePhone();
  const openRecord = (id: string): void => {
    if (onOpen) onOpen(id);
    else void navigate(`/w/${ws}/o/${object}/${id}`);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {selected.size > 0 ? (
        <div className="flex items-center gap-2 border-b bg-accent/60 px-6 py-1.5 text-sm">
          <span>{selected.size} selected</span>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => {
              setConfirm(true);
            }}
          >
            Delete
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setSelected(new Set());
            }}
          >
            Clear selection
          </Button>
        </div>
      ) : null}
      <div ref={gridRef} className="relative min-h-72 flex-1 overflow-auto" onKeyDown={onKey}>
        {phone ? (
          <RecordCards
            label={o?.props.labelPlural}
            groups={groups}
            fields={visible.flatMap((c) => meta.field(object, c.field) ?? [])}
            links={links}
            relationTitle={relationTitle}
            onOpen={openRecord}
          />
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <table
              role="grid"
              aria-label={o?.props.labelPlural}
              aria-rowcount={total ?? rows.length}
              className="w-max min-w-full table-fixed border-collapse text-sm"
            >
              <thead className="sticky top-0 z-10 bg-head-band">
                <tr>
                  <th scope="col" className="sticky left-0 z-20 h-10 w-10 border-y border-hairline bg-head-band pl-6">
                    <Checkbox
                      aria-label="Select all"
                      checked={allSelected}
                      onCheckedChange={(v) => {
                        setSelected(v === true ? new Set(rows.map((r) => r.id)) : new Set());
                      }}
                    />
                  </th>
                  <SortableContext items={visible.map((c) => c.field)} strategy={horizontalListSortingStrategy}>
                    {visible.map((c, i) => {
                      const f = meta.field(object, c.field);
                      if (!f) return null;
                      return (
                        <HeaderCell
                          key={c.field}
                          field={f}
                          first={i === 0}
                          width={widthOf(c, i)}
                          sort={sortOf(c.field)}
                          onResize={(w, done) => {
                            resize(c.field, w, done);
                          }}
                          onSort={(direction) => {
                            onStateChange({ ...state, sorts: [{ field: c.field, direction }] });
                          }}
                          onHide={() => {
                            onStateChange({
                              ...state,
                              columns: state.columns.map((x) => (x.field === c.field ? { ...x, hidden: true } : x)),
                            });
                          }}
                          onEdit={
                            can('manageMetadata')
                              ? () => {
                                  void navigate(`/w/${ws}/builder/${object}`);
                                }
                              : undefined
                          }
                        />
                      );
                    })}
                  </SortableContext>
                  <th className="border-y border-hairline bg-head-band" aria-hidden />
                </tr>
              </thead>
              {groups.map((g) => (
                <tbody key={g.key}>
                  {groupField ? (
                    <tr>
                      <td colSpan={visible.length + 2} className="border-b bg-muted/20 px-2 py-1">
                        <button
                          type="button"
                          aria-expanded={!collapsed.has(g.key)}
                          className="inline-flex items-center gap-1 text-sm font-medium"
                          onClick={() => {
                            const next = new Set(collapsed);
                            if (next.has(g.key)) next.delete(g.key);
                            else next.add(g.key);
                            setCollapsed(next);
                          }}
                        >
                          {collapsed.has(g.key) ? (
                            <ChevronRight className="size-3.5" aria-hidden />
                          ) : (
                            <ChevronDown className="size-3.5" aria-hidden />
                          )}
                          {g.label}
                          <span className="font-normal text-muted-foreground">{g.rows.length}</span>
                        </button>
                      </td>
                    </tr>
                  ) : null}
                  {collapsed.has(g.key)
                    ? null
                    : g.rows.map(({ r, i: rowIndex }) => (
                        <tr
                          key={r.id}
                          aria-selected={selected.has(r.id)}
                          className={cn(
                            'group/row h-[45px] transition-colors hover:bg-sunken',
                            (selected.has(r.id) || r.id === openId) && 'bg-row-open hover:bg-row-open',
                          )}
                        >
                          <td
                            className={cn(
                              'sticky left-0 z-[1] border-b border-neutral-soft pl-6',
                              stuck(selected.has(r.id) || r.id === openId),
                              r.id === openId && 'shadow-[inset_3px_0_0_var(--color-dot-attention)]',
                            )}
                          >
                            <Checkbox
                              aria-label={`Select row ${String(rowIndex + 1)}`}
                              checked={selected.has(r.id)}
                              onCheckedChange={(v) => {
                                const next = new Set(selected);
                                if (v === true) next.add(r.id);
                                else next.delete(r.id);
                                setSelected(next);
                              }}
                            />
                          </td>
                          {visible.map((c, col) => {
                            const f = meta.field(object, c.field);
                            if (!f) return null;
                            const text = displayValue(f.props, r.values[f.props.key], ctx);
                            const isActive = active?.row === rowIndex && active.col === col;
                            const isEditing = editing?.row === rowIndex && editing.col === col;
                            return (
                              <td
                                key={c.field}
                                data-cell={`${String(rowIndex)}:${String(col)}`}
                                tabIndex={isActive || (!active && rowIndex === 0 && col === 0) ? 0 : -1}
                                onClick={() => {
                                  setActive({ row: rowIndex, col });
                                }}
                                onDoubleClick={() => {
                                  if (editable(col)) setEditing({ row: rowIndex, col });
                                }}
                                className={cn(
                                  'h-[45px] max-w-0 truncate border-b border-neutral-soft px-3 outline-none',
                                  col === 0 &&
                                    cn(
                                      'sticky left-10 z-[1] shadow-[1px_0_0_var(--color-rule)]',
                                      stuck(selected.has(r.id) || r.id === openId),
                                    ),
                                  NUMERIC.has(f.props.type) && 'text-right',
                                  isActive && !isEditing && 'ring-2 ring-thread/60 ring-inset',
                                  isEditing && 'p-0',
                                )}
                              >
                                {isEditing ? (
                                  <CellEditor
                                    field={f}
                                    record={r}
                                    {...(editing.seed !== undefined ? { seed: editing.seed } : {})}
                                    onDone={(moved) => {
                                      setEditing(undefined);
                                      if (moved === 'down') move(rowIndex + 1, col);
                                      else if (moved === 'right') move(rowIndex, col + 1);
                                      else move(rowIndex, col);
                                    }}
                                  />
                                ) : col === 0 ? (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    className="max-w-full truncate font-semibold hover:underline"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openRecord(r.id);
                                    }}
                                  >
                                    {text || 'Untitled'}
                                  </button>
                                ) : f.props.type === 'status' ? (
                                  <StatusCell record={r} field={f} text={text} />
                                ) : (
                                  <CellValue meta={meta} field={f} value={r.values[f.props.key]} text={text} links={links} />
                                )}
                              </td>
                            );
                          })}
                          <td className="border-b border-neutral-soft" aria-hidden />
                        </tr>
                      ))}
                </tbody>
              ))}
              {loading ? (
                <GridRowsLoading
                  meta={meta}
                  columns={visible.flatMap((c) => meta.field(object, c.field) ?? [])}
                  rows={rows.length === 0 ? FIRST_ROWS : MORE_ROWS}
                />
              ) : null}
            </table>
          </DndContext>
        )}
        {!loading && rows.length === 0 ? <p className="px-6 py-10 text-center text-muted-foreground">Nothing matches this view.</p> : null}
        {loading && phone ? <CardsLoading cards={rows.length === 0 ? FIRST_ROWS : MORE_ROWS} /> : null}
        {loading ? (
          <span role="status" className="sr-only">
            Loading
          </span>
        ) : null}
      </div>
      <div className="flex items-center gap-3 px-7 py-3 text-xs text-ink-muted">
        <span aria-live="polite">
          {total === undefined
            ? loading && <TextSkeleton className="w-16" />
            : `${total.toLocaleString()} ${(total === 1 ? o?.props.labelSingular : o?.props.labelPlural)?.toLowerCase() ?? 'records'}`}
        </span>
        {hasMore ? (
          <Button variant="outline" size="sm" className="ml-auto" disabled={loading} onClick={onLoadMore}>
            Show more
          </Button>
        ) : null}
      </div>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {selected.size} {selected.size === 1 ? 'record' : 'records'}?
            </AlertDialogTitle>
            <AlertDialogDescription>They disappear from lists and searches. Their history is kept.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep them</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void deleteSelected()}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
