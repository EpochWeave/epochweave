import { cn } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { optionMark } from '../domain/metadata';

const FILL = {
  neutral: 'bg-ink-faint border-ink-faint',
  thread: 'bg-thread border-thread',
  settled: 'bg-settled border-settled',
  attention: 'bg-attention border-attention',
  refused: 'bg-refused border-refused',
} as const;

/** The small mark beside an option: a ring where a flow starts, a dot on the way, a square where it ends. */
export function OptionMark({ color, className }: { color: string | undefined; className?: string }): ReactElement {
  const { tone, shape } = optionMark(color);
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block size-2 shrink-0 border-[1.5px]',
        FILL[tone],
        shape === 'ring' && 'rounded-full bg-transparent',
        shape === 'dot' && 'rounded-full',
        shape === 'square' && 'rounded-[1px]',
        className,
      )}
    />
  );
}

/** A choice shown as a soft pill with its mark. */
export function OptionPill({ color, children }: { color: string | undefined; children: string }): ReactElement {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-rule bg-sunken/70 px-1.5 py-0.5 text-xs font-medium text-ink">
      <OptionMark color={color} />
      <span className="truncate">{children}</span>
    </span>
  );
}

/** A linked record shown as a chip: its initial and name. */
export function LinkChip({ children }: { children: string }): ReactElement {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 text-ink">
      <span
        aria-hidden
        className="grid size-5 shrink-0 place-items-center rounded-full bg-thread-soft text-[10px] font-semibold text-thread"
      >
        {(children.trim()[0] ?? '?').toUpperCase()}
      </span>
      <span className="truncate">{children}</span>
    </span>
  );
}
