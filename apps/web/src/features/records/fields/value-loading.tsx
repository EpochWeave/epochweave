import { BoxSkeleton, TextSkeleton, cn, skeletonWidth } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { pictureKind } from '../../../shared/metadata/layout';
import { NUMERIC, type FieldInfo, type WorkspaceMeta } from '../../../shared/metadata/metadata';

/** A field's value on its way, in the shape its kind is shown in: a pill, a linked name, small photos, a figure. */
export function ValueLoading({ meta, field, n = 0 }: { meta: WorkspaceMeta; field: FieldInfo; n?: number }): ReactElement {
  const { type, target } = field.props;
  if (type === 'select' || type === 'status') return <BoxSkeleton className="h-5 w-20 rounded-full" />;
  if (type === 'image')
    return (
      <div className="flex gap-1">
        <BoxSkeleton className="size-8 rounded-[7px]" />
        <BoxSkeleton className="size-8 rounded-[7px]" />
      </div>
    );
  if (type === 'relation' && pictureKind(meta, target ?? '') !== undefined)
    return (
      <div className="flex items-center gap-1.5">
        <BoxSkeleton className="size-[22px] rounded-full" />
        <TextSkeleton className={skeletonWidth(n)} />
      </div>
    );
  return <TextSkeleton className={NUMERIC.has(type) ? 'w-16' : skeletonWidth(n)} />;
}

/** Column names over rows on their way: the lines of a record, and the records linked to it. */
export function RowsLoading({
  meta,
  columns,
  rows = 3,
  cell,
}: {
  meta: WorkspaceMeta;
  columns: readonly FieldInfo[];
  rows?: number;
  /** The cell's own spacing, as on the real cell. */
  cell: string;
}): ReactElement {
  return (
    <>
      {Array.from({ length: rows }, (_, n) => (
        <tr key={n} aria-hidden className="border-b border-neutral-soft last:border-b-0">
          {columns.map((c, i) => (
            <td key={c.id} data-label={i > 0 ? c.props.label : undefined} className={cell}>
              <div className={cn('flex', NUMERIC.has(c.props.type) && 'justify-end')}>
                <ValueLoading meta={meta} field={c} n={n + i} />
              </div>
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}
