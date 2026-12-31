import { ArrowDown, ArrowUp } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { cn } from 'cn';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '../shadcn/table';
import { BoxSkeleton, TextSkeleton, skeletonWidth, times } from './loading';

/** What a column without a heading holds, for a screen reader. */
const HEAD_OF_ACTIONS = 'More';

export interface Column<R> {
  readonly key: string;
  readonly label: string;
  /** Figures and amounts align to the end, like a ledger. */
  readonly align?: 'start' | 'end';
  readonly sortable?: boolean;
  readonly render: (row: R) => ReactNode;
  readonly width?: string;
  /** What it looks like before its rows arrive, when that is not a line of text. */
  readonly skeleton?: ReactNode;
}

export interface LedgerTableProps<R> {
  /** Read out to screen readers; say what the rows are. */
  readonly caption: string;
  readonly columns: readonly Column<R>[];
  readonly rows: readonly R[];
  readonly rowKey: (row: R) => string;
  readonly sort?: { key: string; direction: 'asc' | 'desc' } | undefined;
  readonly onSortChange?: (sort: { key: string; direction: 'asc' | 'desc' }) => void;
  /** Opening a row (click, or the button in its first cell). */
  readonly onOpen?: (row: R) => void;
  readonly loading?: boolean;
  readonly empty?: ReactNode;
}

/** A simple read-only table: ruled rows, sortable columns, rows that open from the keyboard. */
export function LedgerTable<R>({
  caption,
  columns,
  rows,
  rowKey,
  sort,
  onSortChange,
  onOpen,
  loading,
  empty,
}: LedgerTableProps<R>): ReactElement {
  return (
    <div className="rounded-md border bg-card">
      <Table className="cards-on-phone">
        <TableCaption className="sr-only">{caption}</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((c) => {
              const active = sort?.key === c.key;
              const ariaSort = active ? (sort?.direction === 'asc' ? 'ascending' : 'descending') : 'none';
              return (
                <TableHead
                  key={c.key}
                  aria-sort={c.sortable ? ariaSort : undefined}
                  style={c.width !== undefined ? { width: c.width } : undefined}
                  className={cn('h-9 px-3 text-muted-foreground', c.align === 'end' && 'text-right')}
                >
                  {c.sortable && onSortChange ? (
                    <button
                      type="button"
                      className={cn('inline-flex items-center gap-1 hover:text-foreground', c.align === 'end' && 'flex-row-reverse')}
                      onClick={() => {
                        onSortChange({ key: c.key, direction: active && sort?.direction === 'asc' ? 'desc' : 'asc' });
                      }}
                    >
                      {c.label}
                      {active ? (
                        sort?.direction === 'asc' ? (
                          <ArrowUp className="size-3.5" aria-hidden />
                        ) : (
                          <ArrowDown className="size-3.5" aria-hidden />
                        )
                      ) : null}
                    </button>
                  ) : (
                    c.label || <span className="sr-only">{HEAD_OF_ACTIONS}</span>
                  )}
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={rowKey(row)}
              className={cn(onOpen && 'cursor-pointer')}
              onClick={
                onOpen
                  ? () => {
                      onOpen(row);
                    }
                  : undefined
              }
            >
              {columns.map((c, i) => (
                <TableCell
                  key={c.key}
                  data-label={i > 0 && c.label !== '' ? c.label : undefined}
                  className={cn('h-9 px-3', c.align === 'end' && 'text-right')}
                >
                  {i === 0 && onOpen ? (
                    <button
                      type="button"
                      className="text-left font-medium hover:underline"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpen(row);
                      }}
                    >
                      {c.render(row)}
                    </button>
                  ) : (
                    c.render(row)
                  )}
                </TableCell>
              ))}
            </TableRow>
          ))}
          {loading ? <SkeletonRows columns={columns} rows={rows.length === 0 ? 5 : 2} /> : null}
        </TableBody>
      </Table>
      {loading ? (
        <span role="status" className="sr-only">
          Loading
        </span>
      ) : rows.length === 0 && empty !== undefined ? (
        <div className="border-t px-3 py-6 text-muted-foreground">{empty}</div>
      ) : null}
    </div>
  );
}

/** Rows on their way, under the table's own column names. */
function SkeletonRows<R>({ columns, rows }: { columns: readonly Column<R>[]; rows: number }): ReactElement {
  return (
    <>
      {times(rows).map((n) => (
        <TableRow key={n} aria-hidden className="hover:bg-transparent">
          {columns.map((c, i) => (
            <TableCell
              key={c.key}
              data-label={i > 0 && c.label !== '' ? c.label : undefined}
              className={cn('h-9 px-3', c.align === 'end' && 'text-right')}
            >
              {c.skeleton ??
                (c.label === '' ? (
                  <BoxSkeleton className="h-6 w-14 rounded-lg" />
                ) : (
                  <TextSkeleton className={cn(skeletonWidth(n + i), c.align === 'end' && 'ml-auto w-14')} />
                ))}
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}
