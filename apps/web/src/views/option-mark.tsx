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
