import * as D from '@radix-ui/react-dialog';
import * as M from '@radix-ui/react-dropdown-menu';
import * as T from '@radix-ui/react-tooltip';
import { X } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { cn } from '../domain/cn';

const overlayPanel = 'rounded-overlay border border-rule bg-surface shadow-overlay';

export interface DialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly children: ReactNode;
  /** Buttons at the bottom; the main action last. */
  readonly actions?: ReactNode;
  readonly wide?: boolean;
}

/** A focused task over the page: focus is trapped inside and returns where it came from. */
export function Dialog({ open, onOpenChange, title, description, children, actions, wide }: DialogProps): ReactElement {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-[rgb(17_24_39/0.35)]" />
        <D.Content
          className={cn(
            overlayPanel,
            'fixed left-1/2 top-[12vh] z-50 flex max-h-[76vh] w-[calc(100vw-2rem)] -translate-x-1/2 flex-col',
            wide ? 'max-w-3xl' : 'max-w-lg',
          )}
        >
          <header className="flex items-start justify-between gap-4 border-b border-rule px-5 py-3">
            <div>
              <D.Title className="text-md font-medium text-ink">{title}</D.Title>
              {description !== undefined ? (
                <D.Description className="mt-0.5 text-sm text-ink-muted">{description}</D.Description>
              ) : (
                <D.Description className="sr-only">{title}</D.Description>
              )}
            </div>
            <D.Close className="rounded-control p-1 text-ink-muted hover:bg-sunken" aria-label="Close">
              <X className="size-4" aria-hidden />
            </D.Close>
          </header>
          <div className="overflow-y-auto px-5 py-4">{children}</div>
          {actions !== undefined ? <footer className="flex justify-end gap-2 border-t border-rule px-5 py-3">{actions}</footer> : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export interface MenuItem {
  readonly label: string;
  readonly onSelect: () => void;
  readonly danger?: boolean;
  readonly disabled?: boolean;
}

/** A small list of actions behind a button. */
export function Menu({ trigger, items, label }: { trigger: ReactElement; items: readonly MenuItem[]; label: string }): ReactElement {
  return (
    <M.Root>
      <M.Trigger asChild aria-label={label}>
        {trigger}
      </M.Trigger>
      <M.Portal>
        <M.Content align="end" sideOffset={4} className={cn(overlayPanel, 'z-50 min-w-44 p-1')}>
          {items.map((it) => (
            <M.Item
              key={it.label}
              onSelect={it.onSelect}
              {...(it.disabled !== undefined ? { disabled: it.disabled } : {})}
              className={cn(
                'flex h-8 cursor-default select-none items-center rounded-control px-2 outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-sunken',
                it.danger ? 'text-refused' : 'text-ink',
              )}
            >
              {it.label}
            </M.Item>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

/** A short explanation on hover and keyboard focus. Wrap the app in TooltipProvider once. */
export function Tooltip({ content, children }: { content: ReactNode; children: ReactElement }): ReactElement {
  return (
    <T.Root delayDuration={300}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content sideOffset={4} className="z-50 max-w-64 rounded-control bg-ink px-2 py-1 text-sm text-paper">
          {content}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}

export const TooltipProvider = T.Provider;
