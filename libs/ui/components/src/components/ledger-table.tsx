import { ArrowDown, ArrowUp } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { cn } from '../domain/cn';
import { Spinner } from './display';

export interface Column<R> {
  readonly key: string;
  readonly label: string;
  /** Figures and amounts align to the end, like a ledger. */
  readonly align?: 'start' | 'end';
  readonly sortable?: boolean;
  readonly render: (row: R) => ReactNode;
  readonly width?: string;
}

export interface LedgerTableProps<R> {
  /** Read out to screen readers; say what the rows are. */
  readonly caption: string;
  readonly columns: readonly Column<R>[];
  readonly rows: readonly R[];
  readonly rowKey: (row: R) => string;
  readonly sort?: { key: string; direction: 'asc' | 'desc' } | undefined;
  readonly onSortChange?: (sort: { key: string; direction: 'asc' | 'desc' }) => void;
  /** Opening a row (click, or Enter on its first cell). */
  readonly onOpen?: (row: R) => void;
  readonly loading?: boolean;
  readonly empty?: ReactNode;
}

/** Records as a ruled ledger: dense rows, a sticky header, sortable columns, keyboard-openable rows. */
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
    <div className="overflow-x-auto border-y border-rule bg-surface">
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-rule-strong">
            {columns.map((c) => {
              const active = sort?.key === c.key;
              const ariaSort = active ? (sort?.direction === 'asc' ? 'ascending' : 'descending') : 'none';
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={c.sortable ? ariaSort : undefined}
                  style={c.width !== undefined ? { width: c.width } : undefined}
                  className={cn('sticky top-0 h-9 bg-surface px-3 text-sm font-medium text-ink-muted', c.align === 'end' && 'text-right')}
                >
                  {c.sortable && onSortChange ? (
                    <button
                      type="button"
                      className={cn('inline-flex items-center gap-1 hover:text-ink', c.align === 'end' && 'flex-row-reverse')}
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
                    c.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              className={cn('h-9 border-b border-rule last:border-b-0', onOpen && 'cursor-pointer hover:bg-sunken')}
              onClick={
                onOpen
                  ? () => {
                      onOpen(row);
                    }
                  : undefined
              }
            >
              {columns.map((c, i) => (
                <td key={c.key} className={cn('px-3 text-ink', c.align === 'end' && 'text-right')}>
                  {i === 0 && onOpen ? (
                    <button
                      type="button"
                      className="text-left font-medium text-ink hover:underline"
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
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {loading ? (
        <div className="px-3 py-3">
          <Spinner />
        </div>
      ) : rows.length === 0 && empty !== undefined ? (
        <div className="px-3 py-6 text-ink-muted">{empty}</div>
      ) : null}
    </div>
  );
}
