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
  DropdownMenuLabel,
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
  OptionSelect,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SimpleDialog,
  ToggleGroup,
  ToggleGroupItem,
  notify,
} from '@ew/ui/components';
import { ArrowDown, ArrowUp, ChevronDown, Plus, Search, X } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { describeError } from '../api/client';
import { useRead, useWorkspace } from '../app/workspace';
import type { FieldInfo } from '../domain/metadata';
import { asText, type RecordJson } from '../domain/values';
import type { SavedView, Views } from './use-views';
import {
  CONDITIONS,
  CONDITION_LABEL,
  NO_VALUE,
  groupableFields,
  hasValue,
  valueList,
  type Condition,
  type ViewFilter,
  type ViewState,
} from './view-model';

/** The choices a filter on a field can pick from: options, flow states or related records. */
function useChoices(field: FieldInfo | undefined): { value: string; label: string }[] {
  const { meta } = useWorkspace();
  const target = field?.props.type === 'relation' ? (field.props.target ?? '') : '';
  const related = useRead<{ records: RecordJson[] }>('records.list', { object: target, limit: 200 }, { enabled: target !== '' });
  if (!field) return [];
  if (field.props.type === 'relation') {
    const title = meta.titleField(target);
    return (related.data?.records ?? []).map((r) => ({ value: r.id, label: (title ? asText(r.values[title.props.key]) : '') || r.id }));
  }
  return (field.props.options ?? []).map((o) => ({ value: o.id, label: o.label }));
}

function chipText(f: ViewFilter, field: FieldInfo | undefined, choices: { value: string; label: string }[]): string {
  const label = field?.props.label ?? f.field;
  if (NO_VALUE.has(f.condition)) return `${label} ${CONDITION_LABEL[f.condition]}`;
  const value =
    typeof f.value === 'string'
      ? f.value
      : valueList(f.value)
          .map((v) => choices.find((c) => c.value === v)?.label ?? v)
          .join(', ');
  return `${label} ${CONDITION_LABEL[f.condition]} ${value}`.trim();
}

/** One filter as a chip; opening it edits its condition and value. */
function FilterChip({
  filter,
  field,
  open,
  onOpenChange,
  onChange,
  onRemove,
}: {
  filter: ViewFilter;
  field: FieldInfo | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (f: ViewFilter) => void;
  onRemove: () => void;
}): ReactElement {
  const choices = useChoices(field);
  const conditions = field ? CONDITIONS[field.props.type] : [];
  const choiceField = filter.condition === 'anyOf' || filter.condition === 'noneOf';
  const list = valueList(filter.value);
  const type = field?.props.type;
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        // A chip closed without a value does nothing; take it away.
        if (!o && !hasValue(filter)) onRemove();
      }}
    >
      <div className="inline-flex h-[34px] items-center rounded-[9px] bg-thread-soft pr-1.5 font-medium text-attention">
        <PopoverTrigger asChild>
          <button type="button" className="h-full max-w-72 truncate rounded-l-[9px] pl-[11px] pr-1.5 hover:bg-brand-soft">
            {chipText(filter, field, choices)}
          </button>
        </PopoverTrigger>
        <button
          type="button"
          aria-label={`Remove filter on ${field?.props.label ?? filter.field}`}
          className="h-full border-l px-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={onRemove}
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
      <PopoverContent align="start" className="w-72 p-2">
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
                ...(NO_VALUE.has(next) ? {} : { value: toList ? list : typeof filter.value === 'string' ? filter.value : '' }),
              });
            }}
          />
          {NO_VALUE.has(filter.condition) ? null : choiceField ? (
            <Command className="rounded-md border">
              <CommandInput placeholder={`Find ${field?.props.label.toLowerCase() ?? 'a value'}`} />
              <CommandList className="max-h-56">
                <CommandEmpty>Nothing matches.</CommandEmpty>
                <CommandGroup>
                  {choices.map((c) => {
                    const on = list.includes(c.value);
                    return (
                      <CommandItem
                        key={c.value}
                        value={`${c.label} ${c.value}`}
                        onSelect={() => {
                          onChange({ ...filter, value: on ? list.filter((v) => v !== c.value) : [...list, c.value] });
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
              autoFocus
              aria-label="Value"
              type={type === 'date' ? 'date' : type === 'datetime' ? 'datetime-local' : 'text'}
              inputMode={type === 'integer' || type === 'decimal' || type === 'money' ? 'decimal' : undefined}
              value={typeof filter.value === 'string' ? filter.value : ''}
              onChange={(e) => {
                onChange({ ...filter, value: e.target.value });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onOpenChange(false);
              }}
            />
          )}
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
  fields: FieldInfo[];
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

/** The layout switch: a segmented control, the chosen one raised on white. */
const SEGMENT =
  'h-auto rounded-[7px] border-0 px-3 py-[5px] text-sm text-ink-muted hover:bg-transparent hover:text-ink data-[state=on]:bg-paper data-[state=on]:font-semibold data-[state=on]:text-ink data-[state=on]:shadow-[0_1px_2px_rgb(21_29_42/0.1)]';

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
  const [renaming, setRenaming] = useState<SavedView>();
  const sortable = fields.filter((f) => f.props.type !== 'multiSelect' && f.props.type !== 'json');

  const addFilter = (f: FieldInfo): void => {
    setFilterOpen(false);
    const at = s.filters.findIndex((x) => x.field === f.props.key);
    if (at >= 0) {
      setEditing(at);
      return;
    }
    const condition = CONDITIONS[f.props.type][0] ?? 'is';
    const list = condition === 'anyOf' || condition === 'noneOf';
    set({ filters: [...s.filters, { field: f.props.key, condition, ...(NO_VALUE.has(condition) ? {} : { value: list ? [] : '' }) }] });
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

  const kanbanable = groupable.length > 0;
  const viewMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Add view" className="mb-1.5 text-ink-muted">
          <Plus aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>{views.current.name}</DropdownMenuLabel>
        <DropdownMenuItem
          onSelect={() => {
            setSaveAs(true);
          }}
        >
          <Plus aria-hidden />
          New view from this one
        </DropdownMenuItem>
        {views.current.editable && views.current.props ? (
          <DropdownMenuItem
            onSelect={() => {
              setRenaming(views.current);
            }}
          >
            Rename view
          </DropdownMenuItem>
        ) : null}
        {views.current.removable ? (
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              void views.remove(views.current).then(
                () => {
                  notify({ tone: 'neutral', message: 'View deleted' });
                },
                (e: unknown) => {
                  notify({ tone: 'refused', message: describeError(e) });
                },
              );
            }}
          >
            Delete view
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  // Views show as tabs; past a handful the rest wait in a menu, the current one always shows.
  const MAX_TABS = 5;
  const tabs = views.views.slice(0, MAX_TABS);
  if (!tabs.some((v) => v.key === views.current.key)) tabs.push(views.current);
  const overflow = views.views.filter((v) => !tabs.some((t) => t.key === v.key));

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-end gap-x-1 border-b px-6">
        <nav aria-label="Views" className="-mb-px flex min-w-0 flex-wrap items-end">
          {tabs.map((v) => {
            const on = v.key === views.current.key;
            return (
              <button
                key={v.key}
                type="button"
                aria-current={on ? 'page' : undefined}
                onClick={() => {
                  views.select(v.key);
                }}
                className={`flex h-10 items-center gap-1.5 border-b-2 px-3 text-sm transition-colors ${on ? 'border-ink font-semibold text-ink' : 'border-transparent text-ink-muted hover:text-ink'}`}
              >
                {v.name}
                {v.visibility === 'personal' ? <span className="text-xs font-normal text-ink-faint">only me</span> : null}
              </button>
            );
          })}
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
                    <span className="flex-1 truncate">{v.name}</span>
                    <span className="text-xs text-muted-foreground">{v.visibility === 'personal' ? 'Only me' : ''}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </nav>
        {viewMenu}
        <span className="flex-1" />
        <ToggleGroup
          type="single"
          size="sm"
          aria-label="Layout"
          className="mb-2 gap-0 rounded-[9px] bg-ground p-[3px]"
          value={s.kind}
          onValueChange={(k) => {
            if (k === 'kanban') set({ kind: 'kanban', groupBy: s.groupBy ?? groupable[0]?.props.key });
            else if (k === 'table') set({ kind: 'table' });
          }}
        >
          <ToggleGroupItem value="table" aria-label="Table" className={SEGMENT}>
            Table
          </ToggleGroupItem>
          <ToggleGroupItem value="kanban" aria-label="Board" disabled={!kanbanable} className={SEGMENT}>
            Board
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-6 py-2.5">
        <InputGroup className="h-[34px] w-[260px] rounded-[9px]">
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
            key={`filter:${f.field}`}
            filter={f}
            field={field(f.field)}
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
            <Button variant="ghost" className="h-[34px] rounded-[9px] px-[11px] font-normal text-ink-muted">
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

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="h-[34px] rounded-[9px] px-[11px] font-normal text-ink-muted">
              Columns
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>{s.kind === 'kanban' ? 'Columns from' : 'Group by'}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup
                  value={s.groupBy ?? ''}
                  onValueChange={(g) => {
                    set({ groupBy: g === '' ? undefined : g });
                  }}
                >
                  {s.kind === 'table' ? <DropdownMenuRadioItem value="">No grouping</DropdownMenuRadioItem> : null}
                  {groupable.map((f) => (
                    <DropdownMenuRadioItem key={f.id} value={f.props.key}>
                      {f.props.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>{s.kind === 'kanban' ? 'Fields on cards' : 'Columns'}</DropdownMenuSubTrigger>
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
      {renaming ? (
        <RenameDialog
          view={renaming}
          onClose={() => {
            setRenaming(undefined);
          }}
          onSave={(name) => views.rename(renaming, name)}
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

function RenameDialog({
  view,
  onClose,
  onSave,
}: {
  view: SavedView;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}): ReactElement {
  const [name, setName] = useState(view.name);
  const [error, setError] = useState<unknown>();
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Rename view"
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={name.trim() === ''}
            onClick={() => {
              onSave(name.trim()).then(onClose, setError);
            }}
          >
            Rename view
          </Button>
        </>
      }
    >
      <FormField label="Name" error={error !== undefined ? describeError(error) : undefined}>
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
    </SimpleDialog>
  );
}
