import { useEffect, useState, type ReactElement } from 'react';
import {
  Command as CommandRoot,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '../shadcn/command';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../shadcn/dialog';

export interface CommandMenuItem {
  readonly id: string;
  readonly label: string;
  /** Heading the command is listed under (e.g. "Go to", "Create"). */
  readonly group: string;
  readonly hint?: string;
  /** Other words people may type for it. */
  readonly keywords?: readonly string[];
  readonly run: () => void;
}

/** Open the command menu with Ctrl+K or ⌘K. */
export function useCommandShortcut(open: (value: boolean) => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        open(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
}

/** Everything you can do or open, one keystroke away: type to filter, arrows to choose, Enter to run. */
export function CommandMenu({
  open,
  onOpenChange,
  commands,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  commands: readonly CommandMenuItem[];
}): ReactElement {
  const [query, setQuery] = useState('');
  const groups = [...new Set(commands.map((c) => c.group))];
  // Each opening starts with an empty search.
  const change = (next: boolean): void => {
    if (!next) setQuery('');
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="overflow-hidden p-0" showCloseButton={false}>
        <DialogHeader className="sr-only">
          <DialogTitle>Find a page or an action</DialogTitle>
          <DialogDescription>Type to filter, use the arrow keys to choose, and press Enter.</DialogDescription>
        </DialogHeader>
        {/* The label names the search box for screen readers. */}
        <CommandRoot
          label="Find a page or an action"
          className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-item]]:py-2"
        >
          <CommandInput placeholder="Find a page or an action" value={query} onValueChange={setQuery} />
          <CommandList>
            <CommandEmpty>Nothing matches “{query}”.</CommandEmpty>
            {groups.map((g) => (
              <CommandGroup key={g} heading={g}>
                {commands
                  .filter((c) => c.group === g)
                  .map((c) => (
                    <CommandItem
                      key={c.id}
                      value={`${c.label} ${c.id}`}
                      keywords={[c.group, ...(c.keywords ?? [])]}
                      onSelect={() => {
                        change(false);
                        c.run();
                      }}
                    >
                      {c.label}
                      {c.hint !== undefined ? <CommandShortcut>{c.hint}</CommandShortcut> : null}
                    </CommandItem>
                  ))}
              </CommandGroup>
            ))}
          </CommandList>
        </CommandRoot>
      </DialogContent>
    </Dialog>
  );
}
