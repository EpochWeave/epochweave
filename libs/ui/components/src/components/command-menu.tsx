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
  /** A fainter line under the label. */
  readonly detail?: string;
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

/**
 * Everything you can do or open, one keystroke away: type to filter, arrows to choose, Enter to run.
 * `found` are things looked up elsewhere for what was typed, so they are listed whatever they say.
 */
export function CommandMenu({
  open,
  onOpenChange,
  commands,
  found = [],
  searching = false,
  onQuery,
  placeholder = 'Find a page or an action',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  commands: readonly CommandMenuItem[];
  found?: readonly CommandMenuItem[];
  /** More may still be found. */
  searching?: boolean;
  onQuery?: (query: string) => void;
  placeholder?: string;
}): ReactElement {
  const [query, setQuery] = useState('');
  const all = [...found, ...commands];
  const groups = [...new Set(all.map((c) => c.group))];
  const looked = new Set(found.map((f) => f.id));
  const type = (next: string): void => {
    setQuery(next);
    onQuery?.(next);
  };
  // Each opening starts with an empty search.
  const change = (next: boolean): void => {
    if (!next) type('');
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="overflow-hidden p-0" showCloseButton={false}>
        <DialogHeader className="sr-only">
          <DialogTitle>{placeholder}</DialogTitle>
          <DialogDescription>Type to filter, use the arrow keys to choose, and press Enter.</DialogDescription>
        </DialogHeader>
        {/* The label names the search box for screen readers. */}
        <CommandRoot
          label={placeholder}
          className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-item]]:py-2"
        >
          <CommandInput placeholder={placeholder} value={query} onValueChange={type} />
          <CommandList>
            <CommandEmpty>{searching ? 'Searching' : `Nothing matches “${query}”.`}</CommandEmpty>
            {groups.map((g) => (
              <CommandGroup key={g} heading={g}>
                {all
                  .filter((c) => c.group === g)
                  .map((c) => (
                    <CommandItem
                      key={c.id}
                      value={`${c.label} ${c.id}`}
                      keywords={looked.has(c.id) ? [query] : [c.group, ...(c.keywords ?? [])]}
                      onSelect={() => {
                        change(false);
                        c.run();
                      }}
                    >
                      {c.detail === undefined ? (
                        c.label
                      ) : (
                        <span className="min-w-0">
                          <span className="block truncate">{c.label}</span>
                          <span className="block truncate text-xs text-muted-foreground">{c.detail}</span>
                        </span>
                      )}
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
