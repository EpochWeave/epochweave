import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  cn,
  notify,
} from '@ew/ui/components';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { GripVertical, MoreHorizontal, Plus } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { describeError } from '../../../shared/api/client';
import { useSession } from '../../../shared/workspace/session';
import { useRead, useWorkspace } from '../../../shared/workspace/workspace';
import { useRelationTitles } from './relation-titles';
import type { FieldInfo } from '../../../shared/metadata/metadata';
import { displayValue, type RecordJson } from '../../../shared/format/values';
import type { ApiFilter, ViewState } from './view-model';
import { BoardCardsLoading } from './view-loading';
import { OptionMark } from '../../../shared/ui/option-mark';

const NONE = '∅';

interface TransitionOption {
  readonly field: string;
  readonly event: string;
  readonly to: string;
  readonly allowed: boolean;
  readonly reasons: readonly string[];
}

interface Column {
  readonly key: string;
  readonly label: string;
  readonly color?: string | undefined;
}

export interface KanbanProps {
  readonly object: string;
  readonly state: ViewState;
  readonly filters: readonly ApiFilter[];
  readonly search: string;
  /** Open the new-record form with these values. */
  readonly onNew?: ((values: Record<string, unknown>) => void) | undefined;
}

/** Records as cards in columns, one per option of the view's field. Moving a card changes it. */
export function Kanban({ object, state, filters, search, onNew }: KanbanProps): ReactElement {
  const { id: ws, meta, settings } = useWorkspace();
  const { api } = useSession();
  const qc = useQueryClient();
  const field = state.groupBy !== undefined ? meta.field(object, state.groupBy) : undefined;
  const [dragging, setDragging] = useState<RecordJson>();
  // Moves shown before the server confirms them; dropped on refusal.
  const [moved, setMoved] = useState<ReadonlyMap<string, string>>(new Map());
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));

  const columns: Column[] = field
    ? [...(field.props.options ?? []).map((o) => ({ key: o.id, label: o.label, color: o.color })), { key: NONE, label: 'No value' }]
    : [];
  const base = {
    ...(state.sorts.length > 0 ? { sort: state.sorts.map((s) => ({ field: s.field, direction: s.direction })) } : {}),
    ...(search.trim() !== '' ? { search } : {}),
  };
  const results = useQueries({
    queries: columns.map((c) => {
      const input = {
        object,
        ...base,
        filter: [
          ...filters,
          field
            ? c.key === NONE
              ? { field: field.props.key, op: 'isNull', value: true }
              : { field: field.props.key, op: 'eq', value: c.key }
            : undefined,
        ].filter(Boolean),
        limit: 50,
      };
      return {
        queryKey: [ws, 'records.list', input],
        queryFn: () => api.command<{ records: RecordJson[]; next?: string }>(ws, 'records.list', input),
      };
    }),
  });
  const counts = useRead<{ total: number; groups?: { value: string | null; count: number }[] }>(
    'records.count',
    { object, filter: filters, ...(search.trim() !== '' ? { search } : {}), ...(field ? { groupBy: field.props.key } : {}) },
    { enabled: field !== undefined },
  );

  // Names of linked records on the cards: only those on screen, one request per linked object.
  const linked = state.columns
    .map((c) => meta.field(object, c.field))
    .filter((f): f is FieldInfo => f !== undefined && (f.props.type === 'relation' || f.props.type === 'person'));
  const relationTitle = useRelationTitles(
    linked,
    results.flatMap((r) => r.data?.records ?? []).map((r) => r.values),
  );

  if (!field) return <p className="px-6 py-10 text-muted-foreground">Choose a select or status field for the columns under Options.</p>;
  const isStatus = field.props.type === 'status';
  const cardFields =
    state.compact === true
      ? []
      : state.columns
          .slice(1)
          .filter((c) => c.hidden !== true)
          .map((c) => meta.field(object, c.field))
          .filter((f): f is FieldInfo => f !== undefined && f.id !== field.id)
          .slice(0, 4);
  const title = meta.titleField(object);
  const ctx = { timeZone: settings.timeZone, relationTitle };
  // One card per record, even when a record shows up in two columns' results (it moved between
  // loads).
  const all = [...new Map(results.flatMap((r) => r.data?.records ?? []).map((r) => [r.id, r])).values()];
  const columnOf = (r: RecordJson): string => moved.get(r.id) ?? (r.values[field.props.key] as string | null | undefined) ?? NONE;
  const countOf = (key: string): number | undefined =>
    counts.data?.groups?.find((g) => (g.value ?? NONE) === key)?.count ?? (counts.data ? 0 : undefined);

  const moveTo = async (r: RecordJson, to: string): Promise<void> => {
    const from = columnOf(r);
    if (from === to) return;
    const label = columns.find((c) => c.key === to)?.label ?? to;
    setMoved((m) => new Map(m).set(r.id, to));
    try {
      if (isStatus) {
        const options = await api.command<TransitionOption[]>(ws, 'records.transitions', { object, id: r.id });
        const here = options.filter((o) => o.field === field.props.key && o.to === to);
        const ok = here.find((o) => o.allowed);
        if (!ok)
          throw new Error(
            here.flatMap((o) => o.reasons).join(' ') || `No move from ${columns.find((c) => c.key === from)?.label ?? from} to ${label}`,
          );
        await api.command(ws, 'records.transition', { object, id: r.id, version: r.version, event: ok.event, field: field.props.key });
      } else {
        await api.command(ws, 'records.update', {
          object,
          id: r.id,
          version: r.version,
          values: { [field.props.key]: to === NONE ? null : to },
        });
      }
      notify({ tone: 'settled', message: `Moved to ${label}` });
    } catch (e) {
      notify({ tone: 'refused', message: describeError(e) });
    } finally {
      await qc.invalidateQueries({ queryKey: [ws] });
      setMoved((m) => {
        const next = new Map(m);
        next.delete(r.id);
        return next;
      });
    }
  };

  const onDragEnd = (e: DragEndEvent): void => {
    setDragging(undefined);
    const r = all.find((x) => x.id === e.active.id);
    const to = e.over?.id;
    if (r && typeof to === 'string') void moveTo(r, to);
  };

  const card = (r: RecordJson): ReactElement => (
    <Card
      key={r.id}
      record={r}
      title={(title ? displayValue(title.props, r.values[title.props.key], ctx) : '') || 'Untitled'}
      lines={cardFields
        .map((f) => ({ label: f.props.label, value: displayValue(f.props, r.values[f.props.key], ctx) }))
        .filter((l) => l.value !== '')}
      columns={columns.filter((c) => !(isStatus && c.key === NONE))}
      current={columnOf(r)}
      onMove={(to) => void moveTo(r, to)}
      href={`/w/${ws}/o/${object}/${r.id}`}
    />
  );

  return (
    <DndContext
      sensors={sensors}
      onDragStart={(e) => {
        setDragging(all.find((x) => x.id === e.active.id));
      }}
      onDragCancel={() => {
        setDragging(undefined);
      }}
      onDragEnd={onDragEnd}
    >
      <div
        className="flex min-h-0 flex-1 gap-3 overflow-x-auto bg-paper px-5 py-4"
        role="list"
        aria-label={`${meta.object(object)?.props.labelPlural ?? ''} by ${field.props.label}`}
      >
        {columns.map((c, i) => {
          const records = all.filter((r) => columnOf(r) === c.key);
          // Records the server placed here before an unconfirmed move are shown in their new column.
          const loading = results[i]?.isLoading === true;
          if (c.key === NONE && records.length === 0 && (countOf(NONE) ?? 0) === 0) return null;
          return (
            <ColumnDrop
              key={c.key}
              column={c}
              count={countOf(c.key)}
              onAdd={
                onNew && !isStatus
                  ? () => {
                      onNew(c.key === NONE ? {} : { [field.props.key]: c.key });
                    }
                  : undefined
              }
            >
              {loading ? (
                <>
                  <span role="status" className="sr-only">
                    Loading {c.label}
                  </span>
                  <BoardCardsLoading cards={i % 2 === 0 ? 3 : 2} lines={cardFields.length} />
                </>
              ) : (
                records.map(card)
              )}
              {results[i]?.data?.next !== undefined ? (
                <p className="px-1 text-xs text-muted-foreground">Showing the first 50. Filter to narrow down.</p>
              ) : null}
            </ColumnDrop>
          );
        })}
      </div>
      <DragOverlay>
        {dragging ? (
          <div className="w-64 rotate-1 rounded-md border bg-card p-2 text-sm font-medium shadow-lg">
            {(title ? displayValue(title.props, dragging.values[title.props.key], ctx) : '') || 'Untitled'}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function ColumnDrop({
  column,
  count,
  onAdd,
  children,
}: {
  column: Column;
  count: number | undefined;
  onAdd?: (() => void) | undefined;
  children: React.ReactNode;
}): ReactElement {
  const { setNodeRef, isOver } = useDroppable({ id: column.key });
  return (
    <section
      role="listitem"
      aria-label={column.label}
      ref={setNodeRef}
      className={cn(
        'flex w-72 shrink-0 flex-col gap-2 rounded-sheet bg-sunken p-2 transition-colors',
        isOver && 'bg-accent ring-2 ring-primary/40',
      )}
    >
      <header className="flex h-7 items-center justify-between gap-2 px-1.5">
        <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          {column.key === NONE ? null : <OptionMark color={column.color} />}
          <span className="truncate">{column.label}</span>
          <span className="rounded-full bg-surface px-1.5 text-xs font-medium text-muted-foreground tabular-nums">{count ?? ''}</span>
        </h3>
        {onAdd ? (
          <Button variant="ghost" size="icon-sm" aria-label={`New record in ${column.label}`} onClick={onAdd}>
            <Plus aria-hidden />
          </Button>
        ) : null}
      </header>
      <div className="flex min-h-16 flex-col gap-2">{children}</div>
    </section>
  );
}

function Card({
  record,
  title,
  lines,
  columns,
  current,
  onMove,
  href,
}: {
  record: RecordJson;
  title: string;
  lines: { label: string; value: string }[];
  columns: Column[];
  current: string;
  onMove: (to: string) => void;
  href: string;
}): ReactElement {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({ id: record.id });
  const navigate = useNavigate();
  return (
    // The whole card drags with a pointer; the handle is the keyboard's way to drag it.
    <article
      ref={setNodeRef}
      className={cn(
        'group rounded-md border border-transparent bg-card p-2.5 text-sm shadow-sheet transition-colors hover:border-rule-strong',
        isDragging && 'opacity-40',
      )}
      {...listeners}
    >
      <div className="flex items-start gap-1">
        <button
          type="button"
          ref={setActivatorNodeRef}
          aria-label={`Drag ${title}`}
          className="-ml-1 cursor-grab pointer-coarse:hidden rounded-sm text-muted-foreground/50 hover:text-foreground focus-visible:text-foreground"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-3.5" aria-hidden />
        </button>
        <button type="button" className="touch flex-1 text-left font-medium hover:underline" onClick={() => void navigate(href)}>
          {title}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Move ${title}`}
              className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
              onPointerDown={(e) => {
                e.stopPropagation();
              }}
            >
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Move to</DropdownMenuLabel>
            {columns
              .filter((c) => c.key !== current)
              .map((c) => (
                <DropdownMenuItem
                  key={c.key}
                  onSelect={() => {
                    onMove(c.key);
                  }}
                >
                  {c.label}
                </DropdownMenuItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {lines.length > 0 ? (
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs">
          {lines.map((l) => (
            <div key={l.label} className="contents">
              <dt className="text-muted-foreground">{l.label}</dt>
              <dd className="truncate text-right">{l.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </article>
  );
}
