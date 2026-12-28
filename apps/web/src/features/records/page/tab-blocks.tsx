import type { LayoutElement } from '@ew/shared/contracts';
import { Fragment, type ReactElement } from 'react';

/**
 * A tab's blocks as the design lays them out: figures and documents across the full width, then
 * the other blocks two to a row on a wide screen (the first a little wider), one under another below.
 */
export function TabBlocks({
  blocks,
  draw,
}: {
  blocks: readonly LayoutElement[];
  draw: (block: LayoutElement) => ReactElement;
}): ReactElement {
  const wide = (b: LayoutElement): boolean => b.block === 'highlights' || b.block === 'document' || b.block === 'lines';
  const rows: LayoutElement[][] = [];
  for (const b of blocks) {
    const last = rows.at(-1);
    if (!wide(b) && last !== undefined && last.length === 1 && last[0] !== undefined && !wide(last[0])) last.push(b);
    else rows.push([b]);
  }
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {rows.map((r) =>
        r.length === 2 ? (
          <div key={r.map((b) => b.id).join('+')} className="grid min-w-0 gap-[18px] xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            {r.map((b) => (
              <Fragment key={b.id}>{draw(b)}</Fragment>
            ))}
          </div>
        ) : (
          r.map((b) => <Fragment key={b.id}>{draw(b)}</Fragment>)
        ),
      )}
    </div>
  );
}
