import * as TabsPrimitive from '@radix-ui/react-tabs';
import { cva, type VariantProps } from 'class-variance-authority';
import type { ReactElement, ReactNode } from 'react';
import { cn } from '../domain/cn';

const badge = cva('inline-flex h-5 items-center rounded-control px-1.5 text-xs font-medium', {
  variants: {
    tone: {
      neutral: 'bg-sunken text-ink-muted',
      thread: 'bg-thread-soft text-thread',
      settled: 'bg-settled-soft text-settled',
      attention: 'bg-attention-soft text-attention',
      refused: 'bg-refused-soft text-refused',
    },
  },
  defaultVariants: { tone: 'neutral' },
});

export function Badge({
  tone,
  children,
  className,
}: VariantProps<typeof badge> & { children: ReactNode; className?: string }): ReactElement {
  return <span className={cn(badge({ tone }), className)}>{children}</span>;
}

export function Spinner({ label = 'Loading' }: { label?: string }): ReactElement {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-ink-muted">
      <span aria-hidden className="size-3.5 animate-spin rounded-full border-2 border-rule-strong border-t-thread" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** An empty screen says what belongs here and offers the action that fills it. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }): ReactElement {
  return (
    <div className="flex flex-col items-start gap-2 border-y border-dashed border-rule px-6 py-10">
      <p className="text-md font-medium text-ink">{title}</p>
      {children !== undefined ? <div className="max-w-prose text-ink-muted">{children}</div> : null}
      {action}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }): ReactElement {
  return <kbd className="rounded-control border border-rule-strong bg-surface px-1 text-xs text-ink-muted">{children}</kbd>;
}

export const Tabs = TabsPrimitive.Root;
export function TabList({ children, label }: { children: ReactNode; label: string }): ReactElement {
  return (
    <TabsPrimitive.List aria-label={label} className="flex gap-4 border-b border-rule">
      {children}
    </TabsPrimitive.List>
  );
}
export function Tab({ value, children }: { value: string; children: ReactNode }): ReactElement {
  return (
    <TabsPrimitive.Trigger
      value={value}
      className="-mb-px border-b-2 border-transparent py-2 text-ink-muted hover:text-ink data-[state=active]:border-thread data-[state=active]:text-ink"
    >
      {children}
    </TabsPrimitive.Trigger>
  );
}
export const TabPanel = TabsPrimitive.Content;
