import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { Button, Popover, PopoverContent, PopoverTrigger, Skeleton, ToggleGroup, ToggleGroupItem, cn, notify } from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { describeError } from '../../../shared/api/client';
import { ErrorNote } from '../../../shared/ui/page';
import { OptionMark } from '../../../shared/ui/option-mark';
import { usePhone } from '../../../shared/ui/phone';
import { useSession } from '../../../shared/workspace/session';
import { useWorkspace } from '../../../shared/workspace/workspace';
import type { FieldInfo } from '../../../shared/metadata/metadata';
import { todayIn } from '../../../shared/format/periods';
import { displayValue, type RecordJson } from '../../../shared/format/values';
import {
  addDays,
  addMonths,
  daysBetween,
  daysShown,
  eventsOf,
  momentOf,
  movedBy,
  placeWeek,
  type CalendarEvent,
  type CalendarSpan,
  type DateKind,
  type PlacedEvent,
} from './calendar-model';
import { useRelationTitles } from './relation-titles';
import type { ApiFilter, ViewState } from './view-model';

const PAGE = 200;
/** Enough for a busy month; past it people are told to filter. */
const MOST = 1000;
/** Events shown in a day of the month before "2 more". */
const LANES = 3;

const kindOf = (f: FieldInfo): DateKind => (f.props.type === 'datetime' ? 'datetime' : 'date');
const inUtc = (d: string, options: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));

export interface CalendarProps {
  readonly object: string;
  readonly state: ViewState;
  readonly filters: readonly ApiFilter[];
  readonly search: string;
  readonly onOpen: (id: string) => void;
  /** Open the new-record form with these values. */
  readonly onNew?: ((values: Record<string, unknown>) => void) | undefined;
}

/** Records on the days of a date field: a month or a week at a time. Dragging one to another day changes its date. */
export function Calendar({ object, state, filters, search, onOpen, onNew }: CalendarProps): ReactElement {
  const { id: ws, meta, settings } = useWorkspace();
  const { api } = useSession();
  const qc = useQueryClient();
  const phone = usePhone();
  const { timeZone } = settings;
  const today = todayIn(timeZone);
  const [span, setSpan] = useState<CalendarSpan>('month');
  const [focus, setFocus] = useState(today);
  const [dragging, setDragging] = useState<CalendarEvent>();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const start = state.dateField !== undefined ? meta.field(object, state.dateField) : undefined;
  const end = state.endField !== undefined ? meta.field(object, state.endField) : undefined;
  const days = daysShown(span, focus);
  const first = days[0] ?? focus;
  const last = days.at(-1) ?? focus;
  // A moment's day depends on the zone: a day more on each side is asked for, and what falls outside is not drawn.
  const edge = (f: FieldInfo, d: string): string => (f.props.type === 'datetime' ? `${d}T00:00:00.000Z` : d);
  const within = (f: FieldInfo): ApiFilter[] => [
    { field: f.props.key, op: 'gte', value: edge(f, addDays(first, -1)) },
    { field: f.props.key, op: 'lte', value: edge(f, addDays(last, 2)) },
  ];
  // What starts in these days, and what started before and is not over.
  const parts: ApiFilter[][] = !start
    ? []
    : [
        within(start),
        ...(end
          ? [
              [
                { field: start.props.key, op: 'lt' as const, value: edge(start, addDays(first, -1)) },
                { field: end.props.key, op: 'gte' as const, value: edge(end, addDays(first, -1)) },
              ],
            ]
          : []),
      ];
  const inputs = parts.map((p) => ({
    object,
    filter: [...filters, ...p],
    sort: [{ field: start?.props.key ?? '', direction: 'asc' }],
    ...(search.trim() !== '' ? { search: search.trim() } : {}),
    limit: PAGE,
  }));
  const found = useQuery({
    queryKey: [ws, 'records.list', 'calendar', inputs],
    enabled: start !== undefined,
    queryFn: async () => {
      const records = new Map<string, RecordJson>();
      let more = false;
      for (const input of inputs) {
        let after: string | undefined;
        do {
          const page = await api.command<{ records: RecordJson[]; next?: string }>(ws, 'records.list', {
            ...input,
            ...(after !== undefined ? { after } : {}),
          });
          for (const r of page.records) records.set(r.id, r);
          after = page.next;
        } while (after !== undefined && records.size < MOST);
        more ||= after !== undefined;
      }
      return { records: [...records.values()], more };
    },
  });
  const records = found.data?.records ?? [];

  const title = meta.titleField(object);
  const colour = state.groupBy !== undefined ? meta.field(object, state.groupBy) : undefined;
  const linked = [title, ...state.columns.map((c) => (c.hidden === true ? undefined : meta.field(object, c.field)))].filter(
    (f): f is FieldInfo => f?.props.type === 'relation' || f?.props.type === 'person',
  );
  // Beside its name, what the view shows of a record, as far as the days do not say it already.
  const beside = state.columns
    .filter((c) => c.hidden !== true)
    .map((c) => meta.field(object, c.field))
    .filter((f): f is FieldInfo => f !== undefined && ![title, start, end, colour].some((x) => x?.id === f.id))
    .slice(0, 2);
  const relationTitle = useRelationTitles(
    linked,
    records.map((r) => r.values),
  );
  if (!start) return <p className="px-6 py-10 text-muted-foreground">Choose the date that puts records on the calendar, under Show.</p>;

  const ctx = { timeZone, relationTitle };
  const events = eventsOf(
    records,
    {
      start: { key: start.props.key, kind: kindOf(start) },
      ...(end ? { end: { key: end.props.key, kind: kindOf(end) } } : {}),
    },
    timeZone,
  );
  const about = (e: CalendarEvent): EventText => {
    const { values } = e.record;
    const value = values[start.props.key];
    const option = colour?.props.options?.find((o) => o.id === values[colour.props.key]);
    return {
      name: (title ? displayValue(title.props, values[title.props.key], ctx) : '') || 'Untitled',
      more: beside
        .map((f) => displayValue(f.props, values[f.props.key], ctx))
        .filter((v) => v !== '')
        .join(', '),
      ...(start.props.type === 'datetime' && typeof value === 'string'
        ? { time: new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone }).format(new Date(value)) }
        : {}),
      ...(option ? { color: option.color, choice: option.label } : {}),
    };
  };
  const calculated = meta.calculatedFields(object);
  const locked = [start, end].some((f) => f !== undefined && calculated.has(f.props.key));

  const move = async (e: CalendarEvent, to: string): Promise<void> => {
    const by = daysBetween(e.from, to);
    if (by === 0) return;
    const shifted = (f: FieldInfo): Record<string, string> => {
      const v = e.record.values[f.props.key];
      return typeof v === 'string' && v !== '' ? { [f.props.key]: movedBy(kindOf(f), v, by, timeZone) } : {};
    };
    try {
      await api.command(ws, 'records.update', {
        object,
        id: e.record.id,
        version: e.record.version,
        values: { ...shifted(start), ...(end ? shifted(end) : {}) },
      });
      notify({ tone: 'settled', message: `Moved to ${inUtc(to, { weekday: 'long', day: 'numeric', month: 'long' })}` });
    } catch (error) {
      notify({ tone: 'refused', message: describeError(error) });
    } finally {
      await qc.invalidateQueries({ queryKey: [ws] });
    }
  };
  const onDragEnd = (d: DragEndEvent): void => {
    const event = dragging;
    setDragging(undefined);
    const to = d.over?.id;
    if (!event || typeof to !== 'string') return;
    // Dropped where the hand held it: a week's later part moves by the days it was carried.
    const held: unknown = d.active.data.current?.['from'];
    void move(event, addDays(to, typeof held === 'string' ? daysBetween(held, event.from) : 0));
  };
  const add = onNew
    ? (d: string) => {
        onNew({ [start.props.key]: start.props.type === 'datetime' ? momentOf(d, '09:00', timeZone) : d });
      }
    : undefined;
  const step = (n: number): void => {
    setFocus(span === 'month' ? addMonths(focus, n) : addDays(focus, 7 * n));
  };
  const weeks = Array.from({ length: days.length / 7 }, (_, i) => days[i * 7] ?? first);
  const shared = { about, today, onOpen, onAdd: add };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-6 py-2.5">
        <h2 className="mr-auto text-lg font-semibold tracking-tight" aria-live="polite">
          {span === 'month'
            ? inUtc(focus, { month: 'long', year: 'numeric' })
            : `${inUtc(first, { day: 'numeric', month: 'short' })} to ${inUtc(last, { day: 'numeric', month: 'short', year: 'numeric' })}`}
        </h2>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setFocus(today);
          }}
        >
          Today
        </Button>
        <div className="flex">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={span === 'month' ? 'Previous month' : 'Previous week'}
            onClick={() => {
              step(-1);
            }}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={span === 'month' ? 'Next month' : 'Next week'}
            onClick={() => {
              step(1);
            }}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-label="Shown at a time"
          value={span}
          onValueChange={(v) => {
            if (v === 'month' || v === 'week') setSpan(v);
          }}
        >
          <ToggleGroupItem value="month">Month</ToggleGroupItem>
          <ToggleGroupItem value="week">Week</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {found.error ? (
        <div className="px-6 pb-3">
          <ErrorNote error={found.error} />
        </div>
      ) : null}
      {found.data?.more === true ? (
        <p className="px-6 pb-2 text-sm text-ink-muted">Only the first {MOST.toLocaleString()} are shown. Filter to narrow down.</p>
      ) : null}
      {phone ? (
        <Agenda days={days} focus={focus} span={span} events={events} loading={found.isLoading} onFocus={setFocus} {...shared} />
      ) : (
        <DndContext
          sensors={sensors}
          onDragStart={(d) => {
            setDragging(events.find((e) => e.record.id === d.active.data.current?.['id']));
          }}
          onDragCancel={() => {
            setDragging(undefined);
          }}
          onDragEnd={onDragEnd}
        >
          <div
            role="grid"
            aria-label={`${meta.object(object)?.props.labelPlural ?? ''} by ${start.props.label}`}
            aria-busy={found.isLoading}
            className="mx-6 mb-5 flex min-h-0 flex-1 flex-col overflow-y-auto rounded-sheet border border-hairline bg-card"
          >
            <div role="row" className="sticky top-0 z-10 grid grid-cols-7 border-b border-hairline bg-card">
              {days.slice(0, 7).map((d) => (
                <div key={d} role="columnheader" className="px-2.5 py-2 text-xs font-medium text-ink-muted">
                  {inUtc(d, { weekday: 'short' })}
                </div>
              ))}
            </div>
            {weeks.map((monday, i) => (
              <Week
                key={monday}
                monday={monday}
                month={span === 'month' ? focus.slice(0, 7) : undefined}
                placed={placeWeek(events, monday)}
                loading={found.isLoading && i < 4}
                locked={locked}
                {...shared}
              />
            ))}
          </div>
          <DragOverlay>
            {dragging ? <EventFace text={about(dragging)} className="w-44 shadow-lg ring-1 ring-primary/40" /> : null}
          </DragOverlay>
        </DndContext>
      )}
    </div>
  );
}

interface EventText {
  readonly name: string;
  readonly more: string;
  readonly time?: string;
  readonly color?: string | undefined;
  readonly choice?: string;
}
interface Shared {
  readonly about: (e: CalendarEvent) => EventText;
  readonly today: string;
  readonly onOpen: (id: string) => void;
  readonly onAdd: ((day: string) => void) | undefined;
}

function EventFace({ text, className }: { text: EventText; className?: string }): ReactElement {
  return (
    <span
      className={cn('flex h-[22px] min-w-0 items-center gap-1.5 rounded-[6px] bg-thread-soft px-1.5 text-xs text-ink', className)}
      title={[text.time, text.name, text.more, text.choice].filter(Boolean).join(', ')}
    >
      {text.choice !== undefined ? <OptionMark color={text.color} /> : null}
      {text.time !== undefined ? <span className="shrink-0 tabular-nums text-ink-muted">{text.time}</span> : null}
      <span className="truncate">
        <span className="font-medium">{text.name}</span>
        {text.more !== '' ? <span className="text-ink-muted"> {text.more}</span> : null}
      </span>
      {text.choice !== undefined ? <span className="sr-only">, {text.choice}</span> : null}
    </span>
  );
}

function Week({
  monday,
  month,
  placed,
  loading,
  locked,
  about,
  today,
  onOpen,
  onAdd,
}: Shared & {
  monday: string;
  /** Days of other months are fainter. Left out for a week on its own, which shows everything. */
  month: string | undefined;
  placed: readonly PlacedEvent[];
  loading: boolean;
  locked: boolean;
}): ReactElement {
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const lanes = month === undefined ? Infinity : LANES;
  const shown = placed.filter((p) => p.lane < lanes);
  const rows = Math.max(month === undefined ? 12 : LANES, ...shown.map((p) => p.lane + 1));
  return (
    <div
      role="row"
      className="relative grid flex-1 grid-cols-7 content-start border-b border-hairline last:border-b-0"
      style={{ gridTemplateRows: `28px repeat(${String(rows)}, 24px) minmax(20px, 1fr)` }}
    >
      {days.map((d, i) => {
        const hidden = placed.filter((p) => p.lane >= lanes && p.column <= i && p.column + p.days > i);
        return (
          <Day key={d} day={d} column={i} rows={rows + 2} faint={month !== undefined && !d.startsWith(month)} today={today} onAdd={onAdd}>
            {hidden.length > 0 ? (
              <MoreEvents
                day={d}
                hidden={hidden.length}
                events={placed.filter((p) => p.column <= i && p.column + p.days > i).map((p) => p.event)}
                about={about}
                onOpen={onOpen}
              />
            ) : null}
          </Day>
        );
      })}
      {loading
        ? [1, 3, 4].map((c) => (
            <Skeleton key={c} className="mx-1 h-[22px] rounded-[6px]" style={{ gridColumn: c + 1, gridRow: (c % 2) + 2 }} />
          ))
        : null}
      {shown.map((p) => (
        <Placed key={p.event.record.id} placed={p} monday={monday} text={about(p.event)} locked={locked} onOpen={onOpen} />
      ))}
    </div>
  );
}

function Day({
  day,
  column,
  rows,
  faint,
  today,
  onAdd,
  children,
}: {
  day: string;
  column: number;
  rows: number;
  faint: boolean;
  today: string;
  onAdd: ((day: string) => void) | undefined;
  children: React.ReactNode;
}): ReactElement {
  const { setNodeRef, isOver } = useDroppable({ id: day });
  const label = inUtc(day, { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <div
      ref={setNodeRef}
      role="gridcell"
      aria-label={label}
      aria-current={day === today ? 'date' : undefined}
      className={cn(
        'group/day flex min-w-0 flex-col justify-between border-hairline pb-1 transition-colors',
        column > 0 && 'border-l',
        faint && 'bg-sunken/50',
        isOver && 'bg-accent ring-2 ring-inset ring-primary/40',
      )}
      style={{ gridColumn: column + 1, gridRow: `1 / span ${String(rows)}` }}
    >
      <div className="flex h-[28px] items-center justify-between px-1.5">
        <span
          className={cn(
            'grid size-[22px] place-items-center rounded-full text-xs tabular-nums',
            day === today ? 'bg-primary font-semibold text-primary-ink' : faint ? 'text-ink-faint' : 'text-ink-muted',
          )}
        >
          {Number(day.slice(8))}
        </span>
        {onAdd ? (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Add on ${label}`}
            className="opacity-0 focus-visible:opacity-100 group-hover/day:opacity-100 pointer-coarse:opacity-100"
            onClick={() => {
              onAdd(day);
            }}
          >
            <Plus aria-hidden />
          </Button>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/** One record in a week, over as many days as it takes there. */
function Placed({
  placed: p,
  monday,
  text,
  locked,
  onOpen,
}: {
  placed: PlacedEvent;
  monday: string;
  text: EventText;
  locked: boolean;
  onOpen: (id: string) => void;
}): ReactElement {
  const { id } = p.event.record;
  const { setNodeRef, listeners, isDragging } = useDraggable({
    // A record over two weeks is drawn in both.
    id: `${id}@${monday}`,
    data: { id, from: addDays(monday, p.column) },
    disabled: locked,
  });
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...listeners}
      onClick={() => {
        onOpen(id);
      }}
      className={cn('z-[1] min-w-0 self-start rounded-[6px] px-1 text-left hover:brightness-95', isDragging && 'opacity-40')}
      style={{ gridColumn: `${String(p.column + 1)} / span ${String(p.days)}`, gridRow: p.lane + 2 }}
    >
      <EventFace text={text} className={cn(!p.startsHere && 'rounded-l-none', !p.endsHere && 'rounded-r-none')} />
    </button>
  );
}

function MoreEvents({
  day,
  hidden,
  events,
  about,
  onOpen,
}: {
  day: string;
  hidden: number;
  events: readonly CalendarEvent[];
  about: (e: CalendarEvent) => EventText;
  onOpen: (id: string) => void;
}): ReactElement {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="z-[1] mx-1 rounded-[6px] px-1.5 text-left text-xs font-medium text-ink-muted hover:bg-sunken hover:text-ink"
        >
          {hidden} more
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-2">
        <p className="px-1.5 pb-2 text-sm font-semibold">{inUtc(day, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
          {events.map((e) => (
            <li key={e.record.id}>
              <button
                type="button"
                className="w-full rounded-[6px] text-left hover:brightness-95"
                onClick={() => {
                  onOpen(e.record.id);
                }}
              >
                <EventFace text={about(e)} />
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** On a phone: the days as a small calendar with a mark where something is, and the chosen day as a list. */
function Agenda({
  days,
  focus,
  span,
  events,
  loading,
  onFocus,
  about,
  today,
  onOpen,
  onAdd,
}: Shared & {
  days: readonly string[];
  focus: string;
  span: CalendarSpan;
  events: readonly CalendarEvent[];
  loading: boolean;
  onFocus: (day: string) => void;
}): ReactElement {
  const on = (d: string): CalendarEvent[] => events.filter((e) => e.from <= d && e.to >= d);
  const chosen = on(focus);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-6">
      <div className="grid grid-cols-7 gap-y-0.5">
        {days.slice(0, 7).map((d) => (
          <span key={d} aria-hidden className="pb-1 text-center text-xs text-ink-muted">
            {inUtc(d, { weekday: 'narrow' })}
          </span>
        ))}
        {days.map((d) => {
          const count = on(d).length;
          return (
            <button
              key={d}
              type="button"
              aria-pressed={d === focus}
              aria-label={`${inUtc(d, { weekday: 'long', day: 'numeric', month: 'long' })}, ${String(count)}`}
              onClick={() => {
                onFocus(d);
              }}
              className={cn(
                'mx-auto flex size-11 flex-col items-center justify-center gap-0.5 rounded-full text-sm tabular-nums',
                d === focus ? 'bg-primary font-semibold text-primary-ink' : d === today ? 'font-semibold text-primary-line' : 'text-ink',
                d !== focus && span === 'month' && !d.startsWith(focus.slice(0, 7)) && 'text-ink-faint',
              )}
            >
              {Number(d.slice(8))}
              <span
                aria-hidden
                className={cn('size-1 rounded-full', count === 0 ? 'bg-transparent' : d === focus ? 'bg-primary-ink' : 'bg-primary')}
              />
            </button>
          );
        })}
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-hairline pt-3">
        <h3 className="text-sm font-semibold">{inUtc(focus, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
        {onAdd ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onAdd(focus);
            }}
          >
            <Plus aria-hidden />
            Add
          </Button>
        ) : null}
      </div>
      {loading ? (
        <div className="flex flex-col gap-2 pt-2">
          <Skeleton className="h-11 rounded-[9px]" />
          <Skeleton className="h-11 rounded-[9px]" />
        </div>
      ) : chosen.length === 0 ? (
        <p className="py-6 text-sm text-ink-muted">Nothing on this day.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-hairline">
          {chosen.map((e) => {
            const text = about(e);
            return (
              <li key={e.record.id}>
                <button
                  type="button"
                  className="flex min-h-12 w-full items-center gap-3 py-2 text-left"
                  onClick={() => {
                    onOpen(e.record.id);
                  }}
                >
                  {text.time !== undefined ? <span className="w-16 shrink-0 text-sm tabular-nums text-ink-muted">{text.time}</span> : null}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{text.name}</span>
                    {text.more !== '' ? <span className="block truncate text-sm text-ink-muted">{text.more}</span> : null}
                  </span>
                  {text.choice !== undefined ? (
                    <span className="flex shrink-0 items-center gap-1.5 text-xs text-ink-muted">
                      <OptionMark color={text.color} />
                      {text.choice}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
