import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  OptionSelect,
  Popover,
  PopoverContent,
  PopoverTrigger,
  TextSkeleton,
  cn,
  type SelectOption,
} from '@ew/ui/components';
import { Check, ChevronDown } from 'lucide-react';
import { useDeferredValue, useState, type ReactElement } from 'react';
import type { FieldInfo } from '../../../shared/metadata/metadata';
import { asText, type RecordJson } from '../../../shared/format/values';
import { useRead, useWorkspace } from '../../../shared/workspace/workspace';

/** As many as a plain list offers; with more, the record is searched for. */
const LISTED = 25;
/** Matches shown at once while searching. */
const FOUND = 50;

/** Stands for no choice in a list, whose values cannot be empty. */
export const NOTHING = '#nothing';
/** The way to empty an optional choice again, once there is one. */
export const nothing = (f: FieldInfo['props'], value: string): SelectOption[] =>
  value !== '' && f.required !== true ? [{ value: NOTHING, label: 'None' }] : [];

/** In the order of their names, as people look for them. */
export const byName = (title: FieldInfo | undefined): { sort?: { field: string; direction: 'asc' }[] } =>
  title ? { sort: [{ field: title.props.key, direction: 'asc' }] } : {};

interface Control {
  readonly id: string;
  readonly disabled?: boolean;
  readonly 'aria-label'?: string;
  readonly 'aria-describedby'?: string;
  readonly 'aria-invalid'?: boolean;
}

/** Choosing the record a link points to: from a list, or by searching when there are many. */
export function RelationInput({
  field,
  value,
  onChange,
  control,
}: {
  field: FieldInfo;
  value: string;
  onChange: (id: string) => void;
  control: Control;
}): ReactElement {
  const { meta } = useWorkspace();
  const target = field.props.target ?? '';
  const title = meta.titleField(target);
  const list = useRead<{ records: RecordJson[]; next?: string | null }>(
    'records.list',
    { object: target, limit: LISTED, ...byName(title) },
    { enabled: target !== '' },
  );
  const option = (r: RecordJson): SelectOption => ({ value: r.id, label: title ? asText(r.values[title.props.key]) || r.id : r.id });
  const options = (list.data?.records ?? []).map(option);
  if (list.data?.next != null)
    return <SearchPick field={field} target={target} value={value} onChange={onChange} control={control} option={option} />;
  return (
    <OptionSelect
      {...control}
      value={value === '' ? undefined : value}
      onValueChange={(v) => {
        onChange(v === NOTHING ? '' : v);
      }}
      options={[...nothing(field.props, value), ...options]}
      placeholder="Choose"
      loading={list.isLoading}
    />
  );
}

function SearchPick({
  field,
  target,
  value,
  onChange,
  control,
  option,
}: {
  field: FieldInfo;
  target: string;
  value: string;
  onChange: (id: string) => void;
  control: Control;
  option: (r: RecordJson) => SelectOption;
}): ReactElement {
  const { meta } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const search = useDeferredValue(typed.trim());
  // The chosen record is asked for by itself: it may be far down the list.
  const chosen = useRead<RecordJson>('records.get', { object: target, id: value }, { enabled: value !== '' });
  const found = useRead<{ records: RecordJson[] }>(
    'records.list',
    { object: target, limit: FOUND, ...byName(meta.titleField(target)), ...(search !== '' ? { search } : {}) },
    { enabled: open, keepPrevious: true },
  );
  const plural = (meta.object(target)?.props.labelPlural ?? 'records').toLowerCase();
  const { disabled, ...rest } = control;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          {...rest}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn('h-9 w-full justify-between px-3 font-normal', chosen.data === undefined && 'text-ink-muted')}
        >
          {value !== '' && chosen.isLoading ? (
            <TextSkeleton className="w-24" />
          ) : (
            <span className="truncate">{chosen.data ? option(chosen.data).label : 'Choose'}</span>
          )}
          <ChevronDown aria-hidden className="text-ink-muted" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-56 p-0">
        <Command shouldFilter={false}>
          <CommandInput placeholder={`Find in ${plural}`} value={typed} onValueChange={setTyped} />
          <CommandList className="max-h-64">
            {found.isLoading ? null : <CommandEmpty>Nothing matches.</CommandEmpty>}
            <CommandGroup>
              {[...(search === '' ? nothing(field.props, value) : []), ...(found.data?.records ?? []).map(option)].map((o) => (
                <CommandItem
                  key={o.value}
                  value={o.value}
                  onSelect={() => {
                    onChange(o.value === NOTHING ? '' : o.value);
                    setOpen(false);
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.value === value ? <Check aria-hidden className="size-4" /> : null}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
