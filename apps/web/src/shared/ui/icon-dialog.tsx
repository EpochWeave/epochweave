import { ICON_GROUPS } from '@ew/shared/contracts';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, SimpleDialog, cn } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { IconByName } from './icons';
import { ICON_WORDS } from './own-icon';

const says = (name: string, search: string, words: string[] = []): number =>
  [name, ...words].some((w) => w.toLowerCase().startsWith(search.trim().toLowerCase())) ? 1 : 0;

/** Choose an icon by what it stands for. */
export function IconDialog({
  label,
  value,
  onChoose,
  onClose,
}: {
  /** What the icon is for. */
  label: string;
  value: string | undefined;
  onChoose: (icon: string) => void;
  onClose: () => void;
}): ReactElement {
  return (
    <SimpleDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Icon of ${label}`}
    >
      <Command className="bg-transparent p-0" filter={says} {...(value !== undefined ? { defaultValue: value } : {})}>
        <CommandInput autoFocus placeholder="Search, such as money or vehicle" />
        <CommandList className="mt-2 h-80 max-h-[50dvh]">
          <CommandEmpty>No icon for that. Try another word.</CommandEmpty>
          {Object.entries(ICON_GROUPS).map(([group, icons]) => (
            <CommandGroup
              key={group}
              heading={group}
              className="[&_[cmdk-group-items]]:grid [&_[cmdk-group-items]]:grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] [&_[cmdk-group-items]]:gap-1"
            >
              {icons.map((name) => (
                <CommandItem
                  key={name}
                  value={name}
                  keywords={[group, ...name.split('-'), ...ICON_WORDS[name].split(' ')]}
                  aria-label={name.replaceAll('-', ' ')}
                  className={cn(
                    'grid h-11 place-items-center p-0 [&>svg:last-child:not(:first-child)]:hidden',
                    value === name && 'bg-thread-soft text-thread',
                  )}
                  onSelect={() => {
                    onChoose(name);
                    onClose();
                  }}
                >
                  <IconByName name={name} className="size-5" strokeWidth={1.8} />
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </CommandList>
      </Command>
    </SimpleDialog>
  );
}
