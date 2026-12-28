import { Avatar, AvatarFallback, AvatarImage, cn } from '@ew/ui/components';
import { avatarTint, initials } from '../metadata/layout';
import type { ReactElement } from 'react';
import { optionMark } from '../metadata/metadata';

/** The dot colour of each tone. */
const FILL = {
  neutral: 'bg-dot-neutral border-dot-neutral',
  thread: 'bg-dot-attention border-dot-attention',
  settled: 'bg-dot-settled border-dot-settled',
  attention: 'bg-dot-attention border-dot-attention',
  refused: 'bg-dot-refused border-dot-refused',
  info: 'bg-dot-info border-dot-info',
} as const;

/** The soft fill and text of a pill in each tone. */
const PILL = {
  neutral: 'bg-neutral-soft text-neutral-ink',
  thread: 'bg-attention-soft text-attention',
  settled: 'bg-settled-soft text-settled',
  attention: 'bg-attention-soft text-attention',
  refused: 'bg-refused-soft text-refused',
  info: 'bg-info-soft text-info',
} as const;

/** The small mark beside an option: a ring where a flow starts, a dot on the way, a square where it ends. */
export function OptionMark({ color, className }: { color: string | undefined; className?: string }): ReactElement {
  const { tone, shape } = optionMark(color);
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block size-1.5 shrink-0 border-[1.5px]',
        FILL[tone],
        shape === 'ring' && 'rounded-full bg-transparent',
        shape === 'dot' && 'rounded-full',
        shape === 'square' && 'rounded-[1px]',
        className,
      )}
    />
  );
}

/** A choice shown as a soft pill in its colour, with a dot. */
export function OptionPill({ color, children }: { color: string | undefined; children: string }): ReactElement {
  const { tone } = optionMark(color);
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-full px-[9px] py-[3px] text-xs font-medium leading-none',
        PILL[tone],
      )}
    >
      <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', FILL[tone])} />
      <span className="truncate py-px">{children}</span>
    </span>
  );
}

/**
 * A linked record: its name, with a picture or initials when it is a person or a company (other
 * records, such as a lease, have no picture and show none).
 */
export function LinkChip({
  children,
  picture,
  src,
}: {
  children: string;
  picture?: 'person' | 'company' | undefined;
  src?: string | undefined;
}): ReactElement {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 text-ink">
      {picture !== undefined ? <RecordAvatar name={children} kind={picture} src={src} size="sm" /> : null}
      <span className="truncate">{children}</span>
    </span>
  );
}

/** Avatar tints from the theme, so they follow light and dark. */
const TINTS = [
  'bg-tint-blue text-tint-blue-ink',
  'bg-tint-clay text-tint-clay-ink',
  'bg-tint-green text-tint-green-ink',
  'bg-tint-purple text-tint-purple-ink',
  'bg-tint-amber text-tint-amber-ink',
  'bg-tint-blue text-tint-blue-ink',
] as const;
const SIZE = { sm: 'size-[22px]', md: 'size-6', lg: 'size-10', xl: 'size-14' } as const;
const TEXT = { sm: 'text-[10px]', md: 'text-[11px]', lg: 'text-[15px]', xl: 'text-lg' } as const;

/**
 * A person's photo or initials (round), or a company's logo or initials (rounded square). Only
 * records of picture objects get one.
 */
export function RecordAvatar({
  name,
  kind,
  src,
  size = 'md',
}: {
  name: string;
  kind: 'person' | 'company';
  src?: string | undefined;
  size?: keyof typeof SIZE;
}): ReactElement {
  return (
    <Avatar className={cn(SIZE[size], 'shrink-0 after:hidden', kind === 'company' ? 'rounded-md' : 'rounded-full')}>
      {src !== undefined && src !== '' ? <AvatarImage src={src} alt="" className={kind === 'company' ? 'rounded-md' : ''} /> : null}
      <AvatarFallback
        className={cn('font-semibold tracking-tight', TEXT[size], TINTS[avatarTint(name)], kind === 'company' ? 'rounded-md' : '')}
      >
        {initials(name) || '?'}
      </AvatarFallback>
    </Avatar>
  );
}
