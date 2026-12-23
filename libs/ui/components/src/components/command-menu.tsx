import * as D from '@radix-ui/react-dialog';
import { Search } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type ReactElement } from 'react';
import { cn } from '../domain/cn';
import { Kbd } from './display';

export interface Command {
  readonly id: string;
  readonly label: string;
  /** Heading the command is listed under (e.g. "Go to", "Create"). */
  readonly group: string;
  readonly hint?: string;
  /** Other words people may type for it. */
  readonly keywords?: readonly string[];
  readonly run: () => void;
}

/** Commands whose label or keywords contain every typed word. */
export function filterCommands(commands: readonly Command[], query: string): Command[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return commands.filter((c) => {
    const hay = [c.label, c.group, ...(c.keywords ?? [])].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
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
  commands: readonly Command[];
}): ReactElement {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const shown = useMemo(() => filterCommands(commands, query), [commands, query]);
  // Each opening starts with an empty search.
  const change = (next: boolean): void => {
    if (!next) {
      setQuery('');
      setActive(0);
    }
    onOpenChange(next);
  };
  const run = (c: Command | undefined): void => {
    if (!c) return;
    change(false);
    c.run();
  };
  return (
    <D.Root open={open} onOpenChange={change}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-[rgb(17_24_39/0.35)]" />
        <D.Content className="fixed left-1/2 top-[14vh] z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 rounded-overlay border border-rule bg-surface shadow-overlay">
          <D.Title className="sr-only">Command menu</D.Title>
          <D.Description className="sr-only">Type to find a page or an action, then press Enter.</D.Description>
          <div className="flex items-center gap-2 border-b border-rule px-3">
            <Search className="size-4 text-ink-muted" aria-hidden />
            <input
              autoFocus
              role="combobox"
              aria-expanded="true"
              aria-controls={listId}
              aria-activedescendant={shown[active] ? `${listId}-${shown[active].id}` : undefined}
              aria-label="Find a page or an action"
              placeholder="Find a page or an action"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActive((a) => Math.min(a + 1, shown.length - 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((a) => Math.max(a - 1, 0));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  run(shown[active]);
                }
              }}
              className="h-11 flex-1 bg-transparent text-md text-ink outline-none placeholder:text-ink-faint"
            />
            <Kbd>Esc</Kbd>
          </div>
          <ul id={listId} role="listbox" aria-label="Results" className="max-h-80 overflow-y-auto p-1">
            {shown.length === 0 ? <li className="px-3 py-6 text-ink-muted">Nothing matches “{query}”.</li> : null}
            {shown.map((c, i) => {
              const heading = shown[i - 1]?.group !== c.group ? c.group : undefined;
              return (
                <li key={c.id} role="presentation">
                  {heading !== undefined ? <div className="px-2 pb-1 pt-2 text-xs text-ink-faint">{heading}</div> : null}
                  <div
                    id={`${listId}-${c.id}`}
                    role="option"
                    aria-selected={i === active}
                    onMouseMove={() => {
                      setActive(i);
                    }}
                    onClick={() => {
                      run(c);
                    }}
                    className={cn(
                      'flex h-9 cursor-default items-center justify-between rounded-control px-2 text-ink',
                      i === active && 'bg-thread-soft',
                    )}
                  >
                    <span>{c.label}</span>
                    {c.hint !== undefined ? <span className="text-sm text-ink-muted">{c.hint}</span> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
