import {
  Button,
  Checkbox,
  cn,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Input,
  OptionSelect,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@ew/ui/components';
import type { FieldInfo } from '../../../shared/metadata/metadata';
import { useRead, useWorkspace } from '../../../shared/workspace/workspace';
import {
  type Condition,
  CONDITION_LABEL,
  CONDITIONS,
  hasValue,
  NO_VALUE,
  settled,
  valueList,
  type ViewCondition,
  type ViewFilter,
} from './view-model';
import { asText, displayValue, type RecordJson } from '../../../shared/format/values';
import { byName } from '../fields/relation-input';
import { Plus, X } from 'lucide-react';
import { useMembers } from '../../../shared/workspace/people';
import { Fragment, type ReactElement, useDeferredValue, useState } from 'react';
import { ME } from '@ew/shared/contracts';
import { useRelationTitles } from './relation-titles';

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

export function startOn(f: FieldInfo): ViewCondition {
  const condition = CONDITIONS[f.props.type][0] ?? 'is';
  const list = condition === 'anyOf' || condition === 'noneOf';
  return { field: f.props.key, condition, ...(NO_VALUE.has(condition) ? {} : { value: list ? [] : '' }) };
}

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
export function FilterChip({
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
export function FieldPicker({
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
