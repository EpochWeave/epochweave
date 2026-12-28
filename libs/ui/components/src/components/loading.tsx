/**
 * What a part of the page looks like while its data is on the way: the same boxes, rows and lines, in
 * the same places, so nothing moves when the data arrives. Made of the shadcn/ui Skeleton.
 */
import type { ReactElement, ReactNode } from 'react';
import { cn } from 'cn';
import { Skeleton } from '../shadcn/skeleton';

/** Tells screen readers once that something is loading; the shapes inside are only for the eye. */
export function Loading({
  label = 'Loading',
  className,
  children,
}: {
  label?: string;
  className?: string;
  children: ReactNode;
}): ReactElement {
  return (
    <div role="status" aria-busy className="contents">
      <span className="sr-only">{label}</span>
      <div aria-hidden className={className}>
        {children}
      </div>
    </div>
  );
}

/** A picture, button or control on its way. Its size comes from the class. */
export function BoxSkeleton({ className }: { className?: string }): ReactElement {
  return <Skeleton className={cn('shrink-0 bg-rule motion-reduce:animate-none', className)} />;
}

/** One line of text on its way, as high as a line of the text around it. The class gives its width. */
export function TextSkeleton({ className }: { className?: string }): ReactElement {
  return (
    <div className="flex h-[1lh] min-w-0 items-center">
      <BoxSkeleton className={cn('h-[0.65em] max-w-full shrink rounded-[0.25em]', className)} />
    </div>
  );
}

const WIDTHS = ['w-28', 'w-20', 'w-36', 'w-24', 'w-32'] as const;
/** A width for the nth value of a list or table: uneven, as real values are, and the same on every draw. */
export const skeletonWidth = (n: number): string => WIDTHS[n % WIDTHS.length] ?? WIDTHS[0];

/** 0 to n - 1, to draw something n times. */
export const times = (n: number): readonly number[] => Array.from({ length: n }, (_, i) => i);

const LEAD = {
  icon: 'size-[18px] rounded',
  tile: 'size-9 rounded-[9px]',
  avatar: 'size-8 rounded-full',
} as const;

/** Rows of a list: a mark, a name over a quieter line, and what can be done with it at the end. */
export function RowsSkeleton({
  rows = 3,
  lead,
  lines = 2,
  end = 0,
  className,
}: {
  rows?: number;
  lead?: keyof typeof LEAD;
  lines?: 1 | 2;
  /** How many buttons a row ends with. */
  end?: number;
  /** The row's own spacing and rules, as on the real row. */
  className?: string;
}): ReactElement {
  return (
    <>
      {times(rows).map((n) => (
        <div key={n} className={cn('flex items-center gap-3', className)}>
          {lead !== undefined ? <BoxSkeleton className={LEAD[lead]} /> : null}
          <div className="min-w-0 flex-1">
            <TextSkeleton className={skeletonWidth(n)} />
            {lines === 2 ? (
              <div className="text-[13px]">
                <TextSkeleton className={cn('opacity-60', n % 2 === 0 ? 'w-52' : 'w-40')} />
              </div>
            ) : null}
          </div>
          {times(end).map((b) => (
            <BoxSkeleton key={b} className="h-7 w-16 rounded-lg pointer-coarse:h-11" />
          ))}
        </div>
      ))}
    </>
  );
}

/** Fields of a form: a label over its control. */
export function FormSkeleton({ fields = 3 }: { fields?: number }): ReactElement {
  return (
    <div className="flex flex-col gap-4">
      {times(fields).map((n) => (
        <div key={n} className="flex flex-col gap-1.5 text-sm">
          <TextSkeleton className={skeletonWidth(n)} />
          <BoxSkeleton className="h-8 w-full rounded-lg opacity-60 pointer-coarse:h-11" />
        </div>
      ))}
    </div>
  );
}
