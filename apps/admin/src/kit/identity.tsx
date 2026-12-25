import { Avatar, AvatarFallback, cn } from '@ew/ui/components';
import type { ReactElement, ReactNode } from 'react';

/** The EpochWeave mark: amber weave and slate. */
export function Mark({ className, label = 'EpochWeave' }: { className?: string; label?: string }): ReactElement {
  return (
    <svg viewBox="0 0 32 32" className={className} {...(label === '' ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}>
      <path d="M4 4h14l-4 6H10v3h6l-3 5h-3v4h8l-4 6H4z" className="fill-brand" />
      <path d="M20 4h8l-6 12 6 12h-8l-4-8 3-4z" className="fill-night-muted" />
    </svg>
  );
}

const TINTS = [
  'bg-tint-blue text-tint-blue-ink',
  'bg-tint-clay text-tint-clay-ink',
  'bg-tint-green text-tint-green-ink',
  'bg-tint-purple text-tint-purple-ink',
  'bg-tint-amber text-tint-amber-ink',
  'bg-tint-blue text-tint-blue-ink',
] as const;
const SIZE = { sm: 'size-[22px] text-[10px]', md: 'size-6 text-[11px]', act: 'size-[26px] text-[11px]', lg: 'size-8 text-xs' } as const;

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const pick = words.length > 1 ? [words[0], words[words.length - 1]] : words.slice(0, 1);
  return pick.map((w) => (w ?? '').slice(0, 1).toUpperCase()).join('');
}
function tint(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 997;
  return h % 6;
}

/** Initials in a round tint, as people show in the product. `staff` marks one of us: night and amber. */
export function PersonAvatar({ name, size = 'md', staff }: { name: string; size?: keyof typeof SIZE; staff?: boolean }): ReactElement {
  return (
    <Avatar className={cn(SIZE[size], 'shrink-0 rounded-full after:hidden')}>
      <AvatarFallback
        className={cn(SIZE[size], 'font-semibold tracking-tight', staff === true ? 'bg-night text-brand' : TINTS[tint(name)])}
      >
        {initials(name) || '?'}
      </AvatarFallback>
    </Avatar>
  );
}

/** Name beside its avatar; a second line under the name when given. */
export function Person({
  name,
  sub,
  size = 'md',
  staff,
}: {
  name: string;
  sub?: ReactNode;
  size?: keyof typeof SIZE;
  staff?: boolean;
}): ReactElement {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <PersonAvatar name={name} size={size} {...(staff !== undefined ? { staff } : {})} />
      {sub !== undefined ? (
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="truncate text-ink">{name}</span>
          <span className="truncate text-[12.5px] text-ink-muted">{sub}</span>
        </span>
      ) : (
        <span className="truncate">{name}</span>
      )}
    </span>
  );
}

export type Tone = 'neutral' | 'settled' | 'attention' | 'refused' | 'info';
const FILL: Record<Tone, string> = {
  neutral: 'bg-dot-neutral',
  settled: 'bg-dot-settled',
  attention: 'bg-dot-attention',
  refused: 'bg-dot-refused',
  info: 'bg-dot-info',
};
const PILL: Record<Tone, string> = {
  neutral: 'bg-neutral-soft text-neutral-ink',
  settled: 'bg-settled-soft text-settled',
  attention: 'bg-attention-soft text-attention',
  refused: 'bg-refused-soft text-refused',
  info: 'bg-info-soft text-info',
};

/** A status as a soft pill with a dot, like a stage in a list. */
export function Pill({ tone, children }: { tone: Tone; children: ReactNode }): ReactElement {
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 justify-self-start rounded-full px-[9px] py-[3px] text-xs font-medium leading-none',
        PILL[tone],
      )}
    >
      <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', FILL[tone])} />
      <span className="truncate whitespace-nowrap py-px">{children}</span>
    </span>
  );
}
