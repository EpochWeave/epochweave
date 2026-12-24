import { Avatar, AvatarFallback, AvatarImage, cn } from '@ew/ui/components';
import { avatarTint, initials } from '../domain/layout';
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
  'bg-thread-soft text-thread',
  'bg-settled-soft text-settled',
  'bg-attention-soft text-attention',
  'bg-refused-soft text-refused',
  'bg-sunken text-ink-muted',
  'bg-brand-soft text-brand-ink dark:text-brand',
] as const;
const SIZE = { sm: 'size-5', md: 'size-7', lg: 'size-10', xl: 'size-14' } as const;
const TEXT = { sm: 'text-[0.5625rem]', md: 'text-[0.6875rem]', lg: 'text-sm', xl: 'text-lg' } as const;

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
