import type { SavedView, Views } from './use-views';
import { ArrowDown, ArrowUp, ChevronDown, Plus, Search, X } from 'lucide-react';
import {
  Button,
  ButtonGroup,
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
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Loading,
  notify,
  Popover,
  PopoverContent,
  PopoverTrigger,
  TextSkeleton,
  ToggleGroup,
  ToggleGroupItem,
} from '@ew/ui/components';
import type { FieldInfo } from '../../../shared/metadata/metadata';
import { useRead, useWorkspace } from '../../../shared/workspace/workspace';
import {
  calendarFields,
  fromProps,
  groupableFields,
  keptBy,
  type KindChoice,
  kindOf as storedKind,
  toApiFilter,
  type ViewKind,
  type ViewState,
} from './view-model';
import { describeError } from '../../../shared/api/client';
import { type ReactElement, useState } from 'react';
import { DateChoice, GROUP_LABEL, KindIcon, NewView, SaveAsDialog, UNSORTED } from './view-form';
import { CountBadge, ViewTab } from './view-tab';
import { FieldPicker, FilterChip, startOn } from './view-filters';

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
