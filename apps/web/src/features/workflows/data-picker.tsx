import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import type { Variable } from './domain/variables';

/** "The job card › Customer": where a piece of data comes from, and what it is. */
export function dataName(v: Variable): string {
  const from = v.group.replace(/^(Trigger|Step): /, '');
  return v.group === 'Workflow' ? v.label : `${from.charAt(0).toUpperCase()}${from.slice(1)} › ${v.label}`;
}

/** Choosing a piece of data from the start of the workflow or an earlier step, by searching or by where it comes from. */
export function DataPicker({
  variables,
  trigger,
  onPick,
}: {
  variables: readonly Variable[];
  /** The button that opens it. */
  trigger: ReactElement;
  onPick: (v: Variable) => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const groups = [...new Set(variables.map((v) => v.group))];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="end" className="w-[min(22rem,calc(100vw-2rem))] p-0">
        <Command>
          <CommandInput placeholder="Find data, such as customer" />
          <CommandList className="max-h-72">
            <CommandEmpty>Nothing matches.</CommandEmpty>
            {groups.map((g) => (
              <CommandGroup key={g} heading={g}>
                {variables
                  .filter((v) => v.group === g)
                  .map((v) => (
                    <CommandItem
                      key={v.path}
                      value={`${v.group} ${v.label} ${v.path}`}
                      onSelect={() => {
                        onPick(v);
                        setOpen(false);
                      }}
                    >
                      {v.label}
                    </CommandItem>
                  ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
