import { BoxSkeleton, TextSkeleton, cn, skeletonWidth, times } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { NUMERIC, type FieldInfo, type WorkspaceMeta } from '../../../shared/metadata/metadata';
import { ValueLoading } from '../fields/value-loading';

/** Rows of a grid on their way, under its own columns. */
export function GridRowsLoading({
  meta,
  columns,
  rows,
}: {
  meta: WorkspaceMeta;
  columns: readonly FieldInfo[];
  rows: number;
}): ReactElement {
  return (
    <tbody aria-hidden>
      {times(rows).map((n) => (
        <tr key={n} className="h-[45px]">
          <td className="sticky left-0 z-[1] border-b border-neutral-soft bg-paper pl-6">
            <BoxSkeleton className="size-4 rounded-[4px] opacity-60" />
          </td>
          {columns.map((f, i) => (
            <td
              key={f.id}
              className={cn(
                'h-[45px] max-w-0 border-b border-neutral-soft px-3',
                i === 0 && 'sticky left-10 z-[1] bg-paper shadow-[1px_0_0_var(--color-rule)]',
              )}
            >
              <div className={cn('flex', NUMERIC.has(f.props.type) && 'justify-end')}>
                {i === 0 ? (
                  <TextSkeleton className={cn(skeletonWidth(n), 'h-[0.75em]')} />
                ) : (
                  <ValueLoading meta={meta} field={f} n={n + i} />
                )}
              </div>
            </td>
          ))}
          <td className="border-b border-neutral-soft" />
        </tr>
      ))}
    </tbody>
  );
}

/** Records on their way on a phone, a card each: its name and amount, then who it is about and its stage. */
export function CardsLoading({ cards }: { cards: number }): ReactElement {
  return (
    <ul aria-hidden>
      {times(cards).map((n) => (
        <li key={n} className="flex flex-col gap-1 border-b border-hairline px-6 py-3.5">
          <div className="flex items-baseline justify-between gap-4 text-[15px]">
            <TextSkeleton className={skeletonWidth(n)} />
            <TextSkeleton className="w-20" />
          </div>
          <div className="flex items-center justify-between gap-4 text-sm">
            <TextSkeleton className={skeletonWidth(n + 2)} />
            <BoxSkeleton className="h-5 w-16 rounded-full" />
          </div>
          <div className="text-[13px]">
            <TextSkeleton className="w-52 opacity-60" />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A board column's cards on their way, with a line for each value a card shows. */
export function BoardCardsLoading({ cards, lines }: { cards: number; lines: number }): ReactElement {
  return (
    <>
      {times(cards).map((n) => (
        <div key={n} aria-hidden className="rounded-md bg-card p-2.5 text-sm shadow-sheet">
          <TextSkeleton className={skeletonWidth(n)} />
          {lines > 0 ? (
            <div className="mt-1 flex flex-col gap-0.5 text-xs">
              {times(lines).map((l) => (
                <div key={l} className="flex justify-between gap-2">
                  <TextSkeleton className="w-14 opacity-60" />
                  <TextSkeleton className={l % 2 === 0 ? 'w-20' : 'w-16'} />
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ))}
    </>
  );
}
