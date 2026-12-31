import { type ReactElement, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '@ew/ui/components';
import type { SavedView } from './use-views';
import type { KindChoice } from './view-model';
import { KindIcon, ViewForm } from './view-form';

/** A small count of a view's records beside its name (nothing until it is known). */
export function CountBadge({ count, on }: { count: number | undefined; on?: boolean }): ReactElement | null {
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

/**
 * One view as a tab: its kind's icon and name. Hovering shows ⋯, with Edit view (name and kind in
 * a panel under the tab), New view from this one, and Delete view.
 */
export function ViewTab({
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
