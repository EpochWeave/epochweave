import {
  Button,
  ButtonGroup,
  Checkbox,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  FormField,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Loading,
  OptionSelect,
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
  SimpleDialog,
  TextSkeleton,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
  notify,
} from '@ew/ui/components';
import { ArrowDown, ArrowUp, CalendarDays, ChevronDown, MoreHorizontal, Plus, Search, SquareKanban, Table2, X } from 'lucide-react';
import { Fragment, useDeferredValue, useRef, useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { ME } from '@ew/shared/contracts';
import { useMembers } from '../../../shared/workspace/people';
import { describeError } from '../../../shared/api/client';
import { useRead, useWorkspace } from '../../../shared/workspace/workspace';
import type { FieldInfo } from '../../../shared/metadata/metadata';
import { asText, displayValue, type RecordJson } from '../../../shared/format/values';
import { byName } from '../fields/relation-input';
import { useRelationTitles } from './relation-titles';
import type { SavedView, Views } from './use-views';
import {
  CONDITIONS,
  CONDITION_LABEL,
  NO_VALUE,
  calendarFields,
  forKind,
  fromProps,
  groupableFields,
  hasValue,
  isComplete,
  keptBy,
  kindOf as storedKind,
  toApiFilter,
  valueList,
  type Condition,
  settled,
  type KindChoice,
  type ViewCondition,
  type ViewFilter,
  type ViewKind,
  type ViewState,
} from './view-model';

/** The choices a filter on a field can pick from: options, flow states or related records, which are searched for. */
function useChoices(field: FieldInfo | undefined, chosen: readonly string[], search: string): { value: string; label: string }[] {
  const { meta } = useWorkspace();
  const target = field?.props.type === 'relation' ? (field.props.target ?? '') : '';
  const title = meta.titleField(target);
  const related = useRead<{ records: RecordJson[] }>(
    'records.list',
    { object: target, limit: 50, ...byName(title), ...(search !== '' ? { search } : {}) },
    { enabled: target !== '', keepPrevious: true },
  );
  const members = useMembers(field?.props.type === 'person');
  const key = field?.props.key ?? '';
  // The chosen ones are named by themselves: they may not be among those found.
  const nameOf = useRelationTitles(
    target !== '' && field ? [field] : [],
    chosen.map((id) => ({ [key]: id })),
  );
  if (!field) return [];
  // "Me" is whoever looks, so one view of everyone's own jobs serves the whole team.
  if (field.props.type === 'person') return [{ value: ME, label: 'Me' }, ...(members ?? []).map((m) => ({ value: m.id, label: m.name }))];
  if (field.props.type === 'relation') {
    const found = (related.data?.records ?? []).map((r) => ({
      value: r.id,
      label: (title ? asText(r.values[title.props.key]) : '') || r.id,
    }));
    const rest = chosen.filter((id) => !found.some((c) => c.value === id)).map((id) => ({ value: id, label: nameOf(id) ?? '' }));
    return [...rest, ...found];
  }
  return (field.props.options ?? []).map((o) => ({ value: o.id, label: o.label }));
}

function conditionText(
  f: ViewCondition,
  field: FieldInfo | undefined,
  choices: { value: string; label: string }[],
  timeZone: string,
): string {
  const label = field?.props.label ?? f.field;
  if (NO_VALUE.has(f.condition)) return `${label} ${CONDITION_LABEL[f.condition]}`;
  const isDay = field?.props.type === 'date' || field?.props.type === 'datetime';
  const value =
    typeof f.value === 'string'
      ? // A day is chosen in both, so it is written as one, in the workspace's way.
        (isDay && displayValue({ ...field.props, type: 'date' }, f.value, { timeZone })) || f.value
      : valueList(f.value)
          .map((v) => choices.find((c) => c.value === v)?.label ?? v)
          .join(', ');
  return `${label} ${CONDITION_LABEL[f.condition]} ${value}`.trim();
}

/** A condition in words, with its choices by name. */
function ConditionText({ condition, field }: { condition: ViewCondition; field: FieldInfo | undefined }): ReactElement {
  const { settings } = useWorkspace();
  const choices = useChoices(field, valueList(condition.value), '');
  return <>{conditionText(condition, field, choices, settings.timeZone)}</>;
}

/** What a new condition on a field starts as. */
function startOn(f: FieldInfo): ViewCondition {
  const condition = CONDITIONS[f.props.type][0] ?? 'is';
  const list = condition === 'anyOf' || condition === 'noneOf';
  return { field: f.props.key, condition, ...(NO_VALUE.has(condition) ? {} : { value: list ? [] : '' }) };
}

/** How a field compares and with what. */
function ConditionFields({
  condition: filter,
  field,
  focus,
  onChange,
  onDone,
}: {
  condition: ViewCondition;
  field: FieldInfo | undefined;
  focus: boolean;
  onChange: (f: ViewCondition) => void;
  onDone: () => void;
}): ReactElement {
  const [typed, setTyped] = useState('');
  const chosen = valueList(filter.value);
  const choices = useChoices(field, chosen, useDeferredValue(typed.trim()));
  const searched = field?.props.type === 'relation';
  const conditions = field ? CONDITIONS[field.props.type] : [];
  const choiceField = filter.condition === 'anyOf' || filter.condition === 'noneOf';
  const type = field?.props.type;
  return (
    <div className="flex flex-col gap-2">
      <OptionSelect
        aria-label="Condition"
        value={filter.condition}
        options={conditions.map((c) => ({ value: c, label: CONDITION_LABEL[c] }))}
        onValueChange={(c) => {
          const next = c as Condition;
          const toList = next === 'anyOf' || next === 'noneOf';
          onChange({
            field: filter.field,
            condition: next,
            ...(NO_VALUE.has(next) ? {} : { value: toList ? chosen : typeof filter.value === 'string' ? filter.value : '' }),
          });
        }}
      />
      {NO_VALUE.has(filter.condition) ? null : choiceField ? (
        <Command className="rounded-md border" shouldFilter={!searched}>
          <CommandInput placeholder={`Find ${field?.props.label.toLowerCase() ?? 'a value'}`} value={typed} onValueChange={setTyped} />
          <CommandList className="max-h-56">
            <CommandEmpty>Nothing matches.</CommandEmpty>
            <CommandGroup>
              {choices.map((c) => {
                const on = chosen.includes(c.value);
                return (
                  <CommandItem
                    key={c.value}
                    value={`${c.label} ${c.value}`}
                    onSelect={() => {
                      onChange({ ...filter, value: on ? chosen.filter((v) => v !== c.value) : [...chosen, c.value] });
                    }}
                  >
                    <Checkbox checked={on} aria-hidden tabIndex={-1} className="pointer-events-none" />
                    {c.label}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      ) : (
        <Input
          autoFocus={focus}
          aria-label="Value"
          type={type === 'date' ? 'date' : type === 'datetime' ? 'datetime-local' : 'text'}
          inputMode={type === 'integer' || type === 'decimal' || type === 'money' ? 'decimal' : undefined}
          value={typeof filter.value === 'string' ? filter.value : ''}
          onChange={(e) => {
            onChange({ ...filter, value: e.target.value });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onDone();
          }}
        />
      )}
    </div>
  );
}

/** As many as the server takes after "or". */
const MOST_OR = 5;

/** One filter as a chip; opening it edits its condition and value, and what may hold instead. */
function FilterChip({
  filter,
  fields,
  open,
  onOpenChange,
  onChange,
  onRemove,
}: {
  filter: ViewFilter;
  fields: readonly FieldInfo[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (f: ViewFilter) => void;
  onRemove: () => void;
}): ReactElement {
  const fieldOf = (key: string): FieldInfo | undefined => fields.find((f) => f.props.key === key);
  const { or = [], ...own } = filter;
  const all: readonly ViewCondition[] = [own, ...or];
  const set = ([first, ...rest]: readonly ViewCondition[]): void => {
    if (first) onChange({ ...first, ...(rest.length > 0 ? { or: rest } : {}) });
    else onRemove();
  };
  const [adding, setAdding] = useState(false);
  const name = all.map((c) => fieldOf(c.field)?.props.label ?? c.field).join(' or ');
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (o) return;
        setAdding(false);
        // What is closed without a value does nothing; take it away.
        const kept = settled(filter);
        if (!kept) onRemove();
        else if (all.some((c) => !hasValue(c))) onChange(kept);
      }}
    >
      <div className="inline-flex h-[34px] max-w-full items-center rounded-[9px] bg-thread-soft pr-1.5 font-medium text-thread">
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              'h-full truncate rounded-l-[9px] pl-[11px] pr-1.5 hover:bg-thread/10',
              or.length > 0 ? 'max-w-[34rem]' : 'max-w-72',
            )}
          >
            {all.map((c, n) => (
              <Fragment key={n}>
                {n > 0 ? (
                  <>
                    {' '}
                    <span className="font-normal text-ink-muted">or</span>{' '}
                  </>
                ) : null}
                <ConditionText condition={c} field={fieldOf(c.field)} />
              </Fragment>
            ))}
          </button>
        </PopoverTrigger>
        <button
          type="button"
          aria-label={`Remove filter on ${name}`}
          className="h-full border-l px-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={onRemove}
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
      <PopoverContent align="start" className="max-h-(--radix-popover-content-available-height) w-72 overflow-y-auto p-2">
        <div className="flex flex-col gap-3">
          {all.map((c, n) => {
            const field = fieldOf(c.field);
            const label = field?.props.label ?? c.field;
            return (
              <div
                key={`${String(n)}:${c.field}`}
                role="group"
                aria-label={n === 0 ? label : `or ${label}`}
                className="flex flex-col gap-2"
              >
                {all.length > 1 ? (
                  <div className={cn('flex items-center gap-2 text-sm', n > 0 && 'border-t border-rule pt-3')}>
                    {n > 0 ? <span className="text-ink-muted">or</span> : null}
                    <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${label}`}
                      onClick={() => {
                        set(all.filter((_, i) => i !== n));
                      }}
                    >
                      <X aria-hidden />
                    </Button>
                  </div>
                ) : null}
                <ConditionFields
                  condition={c}
                  field={field}
                  focus={n === all.length - 1}
                  onChange={(next) => {
                    set(all.map((x, i) => (i === n ? next : x)));
                  }}
                  onDone={() => {
                    onOpenChange(false);
                  }}
                />
              </div>
            );
          })}
          {adding ? (
            <div className="-mx-2 -mb-2 border-t border-rule">
              <FieldPicker
                fields={fields}
                placeholder="Or by"
                onPick={(f) => {
                  setAdding(false);
                  set([...all, startOn(f)]);
                }}
              />
            </div>
          ) : or.length < MOST_OR ? (
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              onClick={() => {
                setAdding(true);
              }}
            >
              <Plus aria-hidden />
              Or
            </Button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Pick a field from a searchable list. */
function FieldPicker({
  fields,
  onPick,
  placeholder,
}: {
  fields: readonly FieldInfo[];
  onPick: (f: FieldInfo) => void;
  placeholder: string;
}): ReactElement {
  return (
    <Command>
      <CommandInput placeholder={placeholder} />
      <CommandList className="max-h-64">
        <CommandEmpty>No such field.</CommandEmpty>
        <CommandGroup>
          {fields.map((f) => (
            <CommandItem
              key={f.id}
              value={`${f.props.label} ${f.props.key}`}
              onSelect={() => {
                onPick(f);
              }}
            >
              {f.props.label}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

export interface ViewBarProps {
  readonly object: string;
  readonly views: Views;
  readonly search: string;
  readonly onSearchChange: (s: string) => void;
}

/** Choose a view, search, filter, sort, set columns, grouping and layout, and save it all. */

export function ViewBar({ object, views, search, onSearchChange }: ViewBarProps): ReactElement {
  const { meta } = useWorkspace();
  const s = views.state;
  const set = (patch: Partial<ViewState>): void => {
    views.setState({ ...s, ...patch });
  };
  const fields = meta.fields(object);
  const field = (k: string): FieldInfo | undefined => meta.field(object, k);
  const groupable = groupableFields(meta, object);
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [editing, setEditing] = useState<number>();
  const [saveAs, setSaveAs] = useState(false);
  const sortable = fields.filter((f) => !UNSORTED.has(f.props.type));

  const addFilter = (f: FieldInfo): void => {
    setFilterOpen(false);
    const at = s.filters.findIndex((x) => x.field === f.props.key && !x.or);
    if (at >= 0) {
      setEditing(at);
      return;
    }
    set({ filters: [...s.filters, startOn(f)] });
    setEditing(s.filters.length);
  };

  const save = async (): Promise<void> => {
    try {
      await views.save();
      notify({ tone: 'settled', message: 'View saved' });
    } catch (e) {
      notify({ tone: 'refused', message: describeError(e) });
    }
  };

  const dates = calendarFields(meta, object);
  const deleteView = (v: SavedView): void => {
    void views.remove(v).then(
      () => {
        notify({ tone: 'neutral', message: 'View deleted' });
      },
      (e: unknown) => {
        notify({ tone: 'refused', message: describeError(e) });
      },
    );
  };
  /** Keep a name and kind: on the stored view where you may, else on what you see until you save it. */
  const saveEdit = async (v: SavedView, change: { name: string; choice: KindChoice }): Promise<void> => {
    if (v.editable && v.props) {
      await views.edit(v, change);
      notify({ tone: 'settled', message: 'View saved' });
      return;
    }
    if (v.key !== views.current.key) views.select(v.key);
    set({ groupBy: undefined, dateField: undefined, endField: undefined, ...keptBy(change.choice) });
  };
  // Views show as tabs; past a handful the rest wait in a menu, the current one always shows.
  const MAX_TABS = 5;
  const tabs = views.views.slice(0, MAX_TABS);
  if (!tabs.some((v) => v.key === views.current.key)) tabs.push(views.current);
  const overflow = views.views.filter((v) => !tabs.some((t) => t.key === v.key));
  // How many records each view holds, all in one request (one query on the server), never one per
  // tab. The open view counts with the filters you see, so its badge follows your changes.
  const counted = [...tabs, ...overflow].slice(0, 20);
  const typeOf = (k: string): FieldInfo['props']['type'] | undefined => field(k)?.props.type;
  const counts = useRead<{ counts: number[] }>(
    'records.countEach',
    {
      object,
      queries: counted.map((v) => {
        const filter = toApiFilter(v.key === views.current.key ? s.filters : fromProps(meta, object, v.props).filters, typeOf);
        return filter.length > 0 ? { filter } : {};
      }),
    },
    { keepPrevious: true },
  );
  const countOf = (v: SavedView): number | undefined => {
    const at = counted.findIndex((c) => c.key === v.key);
    return at < 0 ? undefined : counts.data?.counts[at];
  };
  // What is shown for a view: what you see for the open one (it may be changed and not saved yet).
  const choiceOf = (v: SavedView): KindChoice => {
    const from = v.key === views.current.key ? s : fromProps(meta, object, v.props);
    return { kind: from.kind, groupBy: from.groupBy, dateField: from.dateField, endField: from.endField };
  };
  const kindOf = (v: SavedView): ViewKind => (v.key === views.current.key ? s.kind : storedKind(v.props));

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-end gap-x-1 border-b px-6 max-sm:flex-nowrap">
        <nav
          aria-label="Views"
          className="-mb-px flex min-w-0 flex-wrap items-end max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:[scrollbar-width:none]"
        >
          {views.loading ? (
            <Loading label="Loading views" className="flex h-10 items-center gap-6 px-3 text-sm pointer-coarse:h-11">
              <TextSkeleton className="w-24" />
              <TextSkeleton className="w-20 opacity-60" />
            </Loading>
          ) : null}
          {(views.loading ? [] : tabs).map((v) => (
            <ViewTab
              key={v.key}
              view={v}
              object={object}
              choice={choiceOf(v)}
              count={countOf(v)}
              on={v.key === views.current.key}
              onSelect={() => {
                views.select(v.key);
              }}
              onSave={(change) => saveEdit(v, change)}
              onCopy={() => {
                if (v.key !== views.current.key) views.select(v.key);
                setSaveAs(true);
              }}
              {...(v.removable
                ? {
                    onDelete: () => {
                      deleteView(v);
                    },
                  }
                : {})}
            />
          ))}
          {overflow.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex h-10 items-center gap-1 border-b-2 border-transparent px-3 text-sm text-ink-muted hover:text-ink"
                >
                  {overflow.length} more
                  <ChevronDown className="size-3.5" aria-hidden />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-60">
                {overflow.map((v) => (
                  <DropdownMenuItem
                    key={v.key}
                    onSelect={() => {
                      views.select(v.key);
                    }}
                  >
                    <KindIcon kind={kindOf(v)} />
                    <span className="flex-1 truncate">{v.name}</span>
                    <span className="text-xs text-muted-foreground">{v.visibility === 'personal' ? 'Only me' : ''}</span>
                    <CountBadge count={countOf(v)} />
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </nav>
        <NewView
          object={object}
          canManage={views.canManage}
          onSave={async (name, choice, visibility) => {
            await views.saveAs(name, visibility, choice);
            notify({ tone: 'settled', message: `View “${name}” saved` });
          }}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2 px-6 py-2.5 max-sm:gap-x-1">
        <InputGroup className="h-[34px] w-full rounded-[9px] sm:w-[260px]">
          <InputGroupAddon>
            <Search aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Search"
            placeholder={`Search ${meta.object(object)?.props.labelPlural.toLowerCase() ?? ''}`}
            value={search}
            onChange={(e) => {
              onSearchChange(e.target.value);
            }}
          />
        </InputGroup>

        {s.filters.map((f, i) => (
          <FilterChip
            key={`filter:${String(i)}:${f.field}`}
            filter={f}
            fields={fields}
            open={editing === i}
            onOpenChange={(o) => {
              setEditing(o ? i : undefined);
            }}
            onChange={(nf) => {
              set({ filters: s.filters.map((x, j) => (j === i ? nf : x)) });
            }}
            onRemove={() => {
              setEditing(undefined);
              set({ filters: s.filters.filter((_, j) => j !== i) });
            }}
          />
        ))}
        <Popover open={filterOpen} onOpenChange={setFilterOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              className="h-[34px] rounded-[9px] border-dashed border-rule-strong px-[11px] font-normal text-ink-muted"
            >
              <Plus aria-hidden />
              Filter
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-64 p-0"
            // The new filter's own editor opens next; returning focus here would close it at once.
            onCloseAutoFocus={(e) => {
              e.preventDefault();
            }}
          >
            <FieldPicker fields={fields} onPick={addFilter} placeholder="Filter by" />
          </PopoverContent>
        </Popover>

        <span className="flex-1" />

        {/* A calendar has the order of its days. */}
        {s.kind === 'calendar' ? null : (
          <>
            {s.sorts.map((x) => (
              <div key={`sort:${x.field}`} className="inline-flex h-[34px] items-center rounded-[9px] bg-sunken text-ink-muted">
                <button
                  type="button"
                  className="inline-flex h-full items-center gap-1 px-2 hover:bg-muted"
                  aria-label={`Sort by ${field(x.field)?.props.label ?? x.field}, ${x.direction === 'asc' ? 'ascending' : 'descending'}. Change direction`}
                  onClick={() => {
                    set({
                      sorts: s.sorts.map((y) => (y.field === x.field ? { ...y, direction: y.direction === 'asc' ? 'desc' : 'asc' } : y)),
                    });
                  }}
                >
                  {x.direction === 'asc' ? <ArrowUp className="size-3.5" aria-hidden /> : <ArrowDown className="size-3.5" aria-hidden />}
                  {field(x.field)?.props.label ?? x.field}
                </button>
                <button
                  type="button"
                  aria-label={`Remove sort by ${field(x.field)?.props.label ?? x.field}`}
                  className="h-full border-l px-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  onClick={() => {
                    set({ sorts: s.sorts.filter((y) => y.field !== x.field) });
                  }}
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </div>
            ))}
            <Popover open={sortOpen} onOpenChange={setSortOpen}>
              <PopoverTrigger asChild>
                <Button variant="ghost" className="h-[34px] rounded-[9px] px-[11px] max-sm:px-1.5 font-normal text-ink-muted">
                  Sort
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 p-0">
                <div className="border-b p-2">
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    size="sm"
                    value={sortDir}
                    onValueChange={(v) => {
                      if (v === 'asc' || v === 'desc') setSortDir(v);
                    }}
                    className="w-full"
                  >
                    <ToggleGroupItem value="asc" className="flex-1">
                      Ascending
                    </ToggleGroupItem>
                    <ToggleGroupItem value="desc" className="flex-1">
                      Descending
                    </ToggleGroupItem>
                  </ToggleGroup>
                </div>
                <FieldPicker
                  fields={sortable}
                  placeholder="Sort by"
                  onPick={(f) => {
                    setSortOpen(false);
                    set({ sorts: [...s.sorts.filter((x) => x.field !== f.props.key), { field: f.props.key, direction: sortDir }] });
                  }}
                />
              </PopoverContent>
            </Popover>
          </>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="h-[34px] rounded-[9px] px-[11px] max-sm:px-1.5 font-normal text-ink-muted">
              {s.kind === 'calendar' ? 'Show' : 'Columns'}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {s.kind === 'calendar' ? (
              <>
                <DateChoice
                  label="Starts on"
                  fields={dates}
                  value={s.dateField}
                  onChange={(dateField) => {
                    set({ dateField });
                  }}
                />
                <DateChoice
                  label="Ends on"
                  none="The same day"
                  fields={dates.filter((f) => f.props.key !== s.dateField)}
                  value={s.endField}
                  onChange={(endField) => {
                    set({ endField });
                  }}
                />
              </>
            ) : null}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>{GROUP_LABEL[s.kind]}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup
                  value={s.groupBy ?? ''}
                  onValueChange={(g) => {
                    set({ groupBy: g === '' ? undefined : g });
                  }}
                >
                  {s.kind === 'kanban' ? null : (
                    <DropdownMenuRadioItem value="">{s.kind === 'calendar' ? 'Nothing' : 'No grouping'}</DropdownMenuRadioItem>
                  )}
                  {groupable.map((f) => (
                    <DropdownMenuRadioItem key={f.id} value={f.props.key}>
                      {f.props.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                {s.kind === 'kanban' ? 'Fields on cards' : s.kind === 'calendar' ? 'Beside the name' : 'Columns'}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
                {s.columns.map((c, i) => (
                  <DropdownMenuCheckboxItem
                    key={c.field}
                    checked={c.hidden !== true}
                    // The first column names the record; it always shows.
                    disabled={i === 0}
                    onSelect={(e) => {
                      e.preventDefault();
                    }}
                    onCheckedChange={(on) => {
                      set({
                        columns: s.columns.map((x) =>
                          x.field === c.field
                            ? { field: x.field, ...(x.width !== undefined ? { width: x.width } : {}), ...(on ? {} : { hidden: true }) }
                            : x,
                        ),
                      });
                    }}
                  >
                    {field(c.field)?.props.label ?? c.field}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {s.kind === 'kanban' ? (
              <DropdownMenuCheckboxItem
                checked={s.compact === true}
                onCheckedChange={(on) => {
                  set({ compact: on });
                }}
              >
                Compact cards
              </DropdownMenuCheckboxItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>

        {views.dirty ? (
          <div className="flex items-center gap-1.5 border-l pl-2">
            <Button variant="ghost" size="sm" onClick={views.reset}>
              Reset
            </Button>
            {views.current.editable ? (
              <ButtonGroup>
                <Button size="sm" disabled={views.busy} onClick={() => void save()}>
                  Save view
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" className="px-1.5" aria-label="More ways to save">
                      <ChevronDown aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onSelect={() => {
                        setSaveAs(true);
                      }}
                    >
                      Save as new view
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </ButtonGroup>
            ) : (
              <Button
                size="sm"
                onClick={() => {
                  setSaveAs(true);
                }}
              >
                Save as new view
              </Button>
            )}
          </div>
        ) : null}
      </div>

      {saveAs ? (
        <SaveAsDialog
          canManage={views.canManage}
          initialName={views.current.visibility === 'default' ? '' : `${views.current.name} (copy)`}
          onClose={() => {
            setSaveAs(false);
          }}
          onSave={async (name, visibility) => {
            await views.saveAs(name, visibility);
            notify({ tone: 'settled', message: `View “${name}” saved` });
          }}
        />
      ) : null}
    </div>
  );
}

function SaveAsDialog({
  canManage,
  initialName,
  onClose,
  onSave,
}: {
  canManage: boolean;
  initialName: string;
  onClose: () => void;
  onSave: (name: string, visibility: 'personal' | 'workspace') => Promise<void>;
}): ReactElement {
  const [name, setName] = useState(initialName);
  const [visibility, setVisibility] = useState<'personal' | 'workspace'>('personal');
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const submit = async (): Promise<void> => {
    setBusy(true);
    try {
      await onSave(name.trim(), visibility);
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Save as a new view"
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || name.trim() === ''} onClick={() => void submit()}>
            Save view
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormField label="Name">
          {(p) => (
            <Input
              {...p}
              autoFocus
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
          )}
        </FormField>
        <FormField label="Who sees it" hint={canManage ? undefined : 'Views for everyone need the “Save views for everyone” ability.'}>
          {(p) => (
            <OptionSelect
              {...p}
              value={visibility}
              onValueChange={(v) => {
                setVisibility(v === 'workspace' ? 'workspace' : 'personal');
              }}
              options={[
                { value: 'personal', label: 'Only me' },
                ...(canManage ? [{ value: 'workspace', label: 'Everyone in the workspace' }] : []),
              ]}
            />
          )}
        </FormField>
        {error !== undefined ? (
          <p role="alert" className="text-sm text-destructive">
            {describeError(error)}
          </p>
        ) : null}
      </div>
    </SimpleDialog>
  );
}

/** A small count of a view's records beside its name (nothing until it is known). */
function CountBadge({ count, on }: { count: number | undefined; on?: boolean }): ReactElement | null {
  if (count === undefined) return null;
  return (
    <span
      className={`ew-figures min-w-5 rounded-full px-1.5 text-center text-[11px] font-medium leading-[18px] ${on === true ? 'bg-primary text-primary-ink' : 'bg-sunken text-ink-muted'}`}
    >
      <span className="sr-only">, </span>
      {count.toLocaleString()}
      <span className="sr-only"> {count === 1 ? 'record' : 'records'}</span>
    </span>
  );
}

/** One of the dates of a calendar view, picked in its menu. */
function DateChoice({
  label,
  none,
  fields,
  value,
  onChange,
}: {
  label: string;
  /** Offered when the view works without it. */
  none?: string;
  fields: readonly FieldInfo[];
  value: string | undefined;
  onChange: (field: string | undefined) => void;
}): ReactElement {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>{label}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuRadioGroup
          value={value ?? ''}
          onValueChange={(v) => {
            onChange(v === '' ? undefined : v);
          }}
        >
          {none !== undefined ? <DropdownMenuRadioItem value="">{none}</DropdownMenuRadioItem> : null}
          {fields.map((f) => (
            <DropdownMenuRadioItem key={f.id} value={f.props.key}>
              {f.props.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

const GROUP_LABEL: Readonly<Record<ViewKind, string>> = { table: 'Group by', kanban: 'Columns from', calendar: 'Coloured by' };

/** Field types that have no order. */
const UNSORTED: ReadonlySet<string> = new Set(['multiSelect', 'json', 'file', 'image']);
const VIEW_KINDS = ['table', 'kanban', 'calendar'] as const satisfies readonly ViewKind[];
const KIND_ICON = { table: Table2, kanban: SquareKanban, calendar: CalendarDays } as const;
const KIND_LABEL: Readonly<Record<ViewKind, string>> = { table: 'Table', kanban: 'Board', calendar: 'Calendar' };
const KIND_HINT: Readonly<Record<ViewKind, string>> = {
  table: 'Table: rows and columns',
  kanban: 'Board: a column per stage or choice',
  calendar: 'Calendar: records on their dates',
};

/** The icon of a view's kind. */
function KindIcon({ kind, className }: { kind: ViewKind; className?: string }): ReactElement {
  const Icon = KIND_ICON[kind];
  return <Icon aria-hidden className={className ?? 'size-4 shrink-0'} strokeWidth={1.8} />;
}

/**
 * One view as a tab: its kind's icon and name. Hovering shows ⋯, with Edit view (name and kind in
 * a panel under the tab), New view from this one, and Delete view.
 */
function ViewTab({
  view,
  object,
  choice,
  count,
  on,
  onSelect,
  onSave,
  onCopy,
  onDelete,
}: {
  view: SavedView;
  object: string;
  choice: KindChoice;
  count: number | undefined;
  on: boolean;
  onSelect: () => void;
  onSave: (change: { name: string; choice: KindChoice }) => Promise<void>;
  onCopy: () => void;
  onDelete?: () => void;
}): ReactElement {
  const [editing, setEditing] = useState(false);
  const opening = useRef(false);
  return (
    <Popover open={editing} onOpenChange={setEditing}>
      <PopoverAnchor asChild>
        <div
          className={`group/tab relative flex h-10 shrink-0 items-center whitespace-nowrap border-b-2 ${on ? 'border-primary-line' : 'border-transparent'}`}
        >
          <button
            type="button"
            aria-current={on ? 'page' : undefined}
            onClick={onSelect}
            className={`touch flex h-full items-center gap-1.5 pl-3 pr-1 text-sm transition-colors ${on ? 'font-semibold text-ink' : 'text-ink-muted hover:text-ink'}`}
          >
            <KindIcon kind={choice.kind} className={`size-4 shrink-0 ${on ? 'text-ink' : 'text-ink-faint'}`} />
            <span>{view.name}</span>
            {view.visibility === 'personal' ? <span className="text-xs font-normal text-ink-faint">only me</span> : null}
            <CountBadge count={count} on={on} />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`More about the view ${view.name}`}
                className="mr-1 size-6 rounded-md text-ink-muted opacity-0 focus-visible:opacity-100 group-hover/tab:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100"
              >
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="w-56"
              onCloseAutoFocus={(e) => {
                // Opening the edit panel: focus goes into the panel, not back to the menu button.
                if (opening.current) {
                  e.preventDefault();
                  opening.current = false;
                }
              }}
            >
              <DropdownMenuItem
                onSelect={() => {
                  opening.current = true;
                  setEditing(true);
                }}
              >
                Edit view
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onCopy}>New view from this one</DropdownMenuItem>
              {onDelete !== undefined ? (
                <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                  Delete view
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </PopoverAnchor>
      <PopoverContent align="start" className="w-[22rem] max-w-[calc(100vw-1.5rem)] p-0">
        <ViewForm
          title="Edit view"
          initialName={view.name}
          object={object}
          initial={choice}
          nameLocked={!view.editable || view.props === undefined}
          onCancel={() => {
            setEditing(false);
          }}
          onSave={async (name, picked) => {
            await onSave({ name, choice: picked });
            setEditing(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** The + after the tabs: a new view with its name, kind and who sees it, in the same panel. */
function NewView({
  object,
  canManage,
  onSave,
}: {
  object: string;
  canManage: boolean;
  onSave: (name: string, choice: KindChoice, visibility: 'personal' | 'workspace') => Promise<void>;
}): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Add view" className="mb-1.5 text-ink-muted">
          <Plus aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[22rem] max-w-[calc(100vw-1.5rem)] p-0">
        <ViewForm
          title="New view"
          initialName=""
          object={object}
          initial={{ kind: 'table' }}
          canManage={canManage}
          onCancel={() => {
            setOpen(false);
          }}
          onSave={async (name, choice, visibility) => {
            await onSave(name, choice, visibility ?? 'personal');
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** A view's name, how it is shown with the fields that needs, and for a new view who sees it. */
function ViewForm({
  title,
  object,
  initialName,
  initial,
  nameLocked,
  canManage,
  onCancel,
  onSave,
}: {
  title: string;
  object: string;
  initialName: string;
  initial: KindChoice;
  /** The name is not yours to change: only how it is shown applies, to what you see until you save it. */
  nameLocked?: boolean;
  /** Given for a new view: whether you may also save it for everyone. */
  canManage?: boolean;
  onCancel: () => void;
  onSave: (name: string, choice: KindChoice, visibility?: 'personal' | 'workspace') => Promise<void>;
}): ReactElement {
  const [name, setName] = useState(initialName);
  const { meta } = useWorkspace();
  const [choice, setChoice] = useState<KindChoice>(initial);
  const [visibility, setVisibility] = useState<'personal' | 'workspace'>('personal');
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const submit = async (): Promise<void> => {
    if (name.trim() === '' || !isComplete(choice)) return;
    setBusy(true);
    setError(undefined);
    try {
      await onSave(name.trim(), choice, canManage !== undefined ? visibility : undefined);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-3.5 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="font-semibold text-ink">{title}</p>
      <FormField label="Name" hint={nameLocked === true ? 'Only people who manage views can rename this view.' : undefined}>
        {(p) => (
          <Input
            {...p}
            autoFocus={nameLocked !== true}
            disabled={nameLocked === true}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        )}
      </FormField>
      <div className="flex flex-col gap-3 rounded-xl border border-rule p-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm">
            <span className="text-ink-muted">Shown as</span> <span className="font-medium text-ink">{KIND_LABEL[choice.kind]}</span>
          </span>
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={0}
            aria-label="Shown as"
            value={choice.kind}
            onValueChange={(v) => {
              const kind = VIEW_KINDS.find((k) => k === v);
              if (kind !== undefined) setChoice(forKind(meta, object, kind, choice));
            }}
          >
            {VIEW_KINDS.map((k) => (
              <Tooltip key={k}>
                <TooltipTrigger asChild>
                  {/* The tooltip's own data-state would hide which one is on, so the choice is read from aria-checked. */}
                  <ToggleGroupItem
                    value={k}
                    aria-label={KIND_LABEL[k]}
                    className="w-10 aria-checked:bg-primary aria-checked:text-primary-ink pointer-coarse:h-10 pointer-coarse:w-12"
                  >
                    <KindIcon kind={k} />
                  </ToggleGroupItem>
                </TooltipTrigger>
                <TooltipContent>{KIND_HINT[k]}</TooltipContent>
              </Tooltip>
            ))}
          </ToggleGroup>
        </div>
        <KindFields object={object} choice={choice} onChange={setChoice} />
        {nameLocked === true ? (
          <p className="text-xs text-ink-muted">This changes what you see; save it as a new view to keep it.</p>
        ) : null}
      </div>
      {canManage === true ? (
        <div role="radiogroup" aria-label="Who sees it" className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink">Who sees it</span>
          <div className="grid grid-cols-2 gap-1.5">
            {(['personal', 'workspace'] as const).map((w) => (
              <button
                key={w}
                type="button"
                role="radio"
                aria-checked={visibility === w}
                onClick={() => {
                  setVisibility(w);
                }}
                className={`h-9 rounded-[9px] border font-medium transition-colors ${visibility === w ? 'border-primary bg-primary text-primary-ink' : 'border-rule bg-paper text-ink hover:bg-sunken'}`}
              >
                {w === 'personal' ? 'Only me' : 'Everyone'}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {error !== undefined ? (
        <p role="alert" className="text-sm text-refused">
          {describeError(error)}
        </p>
      ) : null}
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || name.trim() === '' || !isComplete(choice)}>
          {nameLocked === true ? 'Apply' : 'Save view'}
        </Button>
      </div>
    </form>
  );
}

const NO_FIELD = 'none';

/** The fields a board or a calendar is drawn from, or what to add when there is none. */
function KindFields({
  object,
  choice,
  onChange,
}: {
  object: string;
  choice: KindChoice;
  onChange: (c: KindChoice) => void;
}): ReactElement | null {
  const { id: ws, meta, can } = useWorkspace();
  const many = meta.object(object)?.props.labelPlural ?? 'Records';
  const pick = (
    label: string,
    fields: readonly FieldInfo[],
    value: string | undefined,
    set: (field: string | undefined) => void,
    none?: string,
  ): ReactElement => (
    <FormField label={label}>
      {(p) => (
        <OptionSelect
          {...p}
          value={value ?? (none !== undefined ? NO_FIELD : undefined)}
          placeholder="Choose a field"
          options={[
            ...(none !== undefined ? [{ value: NO_FIELD, label: none }] : []),
            ...fields.map((f) => ({ value: f.props.key, label: f.props.label })),
          ]}
          onValueChange={(v) => {
            set(v === NO_FIELD ? undefined : v);
          }}
        />
      )}
    </FormField>
  );
  const missing = (needs: string): ReactElement => (
    <p className="text-sm text-ink-muted">
      {many} have no {needs} field.{' '}
      {can('manageMetadata') ? (
        <Link className="font-medium text-thread underline-offset-4 hover:underline" to={`/w/${ws}/builder/${object}`}>
          Add one in the Builder
        </Link>
      ) : (
        'Ask whoever sets up this workspace to add one.'
      )}
    </p>
  );
  const choices = groupableFields(meta, object);
  if (choice.kind === 'kanban') {
    if (choices.length === 0) return missing('stage or choice');
    const columns = meta.field(object, choice.groupBy ?? '')?.props.options ?? [];
    return (
      <div className="flex flex-col gap-2">
        {pick('Columns from', choices, choice.groupBy, (groupBy) => {
          onChange({ ...choice, groupBy });
        })}
        {columns.length > 0 ? <p className="text-xs text-ink-muted">{columns.map((o) => o.label).join(', ')}</p> : null}
      </div>
    );
  }
  if (choice.kind === 'calendar') {
    const dates = calendarFields(meta, object);
    if (dates.length === 0) return missing('date');
    return (
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          {pick('Starts on', dates, choice.dateField, (dateField) => {
            onChange({ ...choice, dateField, endField: choice.endField === dateField ? undefined : choice.endField });
          })}
          {pick(
            'Ends on',
            dates.filter((f) => f.props.key !== choice.dateField),
            choice.endField,
            (endField) => {
              onChange({ ...choice, endField });
            },
            'The same day',
          )}
        </div>
        {choices.length > 0
          ? pick(
              'Coloured by',
              choices,
              choice.groupBy,
              (groupBy) => {
                onChange({ ...choice, groupBy });
              },
              'Nothing',
            )
          : null}
      </div>
    );
  }
  return null;
}
