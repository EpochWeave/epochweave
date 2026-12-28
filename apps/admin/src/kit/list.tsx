import { InputGroup, InputGroupAddon, InputGroupInput, TextSkeleton, cn, skeletonWidth, times } from '@ew/ui/components';
import { Search } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { describeError } from '../api';

export function ErrorNote({ error }: { error: unknown }): ReactElement {
  return (
    <p role="alert" className="rounded-lg bg-refused-soft px-3 py-2 text-sm text-refused">
      {describeError(error)}
    </p>
  );
}

/** A list page's top: its name and actions. */
export function ListHeader({ title, actions }: { title: string; actions?: ReactNode }): ReactElement {
  return (
    <header className="flex flex-wrap items-center gap-2.5 px-6 pb-2.5 pt-3.5">
      <h1 className="min-w-0 flex-1 truncate text-xl font-semibold tracking-tight text-ink">{title}</h1>
      {actions}
    </header>
  );
}

/** The list's saved views as tabs, each with its count. */
export function ViewTabs<K extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: readonly { key: K; label: string; count?: number | undefined }[];
  value: K;
  onChange: (k: K) => void;
}): ReactElement {
  return (
    <div className="flex flex-wrap items-end gap-x-1 border-b border-hairline px-6">
      <nav aria-label="Views" className="-mb-px flex min-w-0 flex-wrap items-end">
        {tabs.map((t) => {
          const on = t.key === value;
          return (
            <button
              key={t.key}
              type="button"
              aria-current={on ? 'page' : undefined}
              onClick={() => {
                onChange(t.key);
              }}
              className={cn(
                'flex h-10 items-center gap-1.5 border-b-2 px-3 text-sm transition-colors',
                on ? 'border-ink font-semibold text-ink' : 'border-transparent text-ink-muted hover:text-ink',
              )}
            >
              {t.label}
              {t.count !== undefined ? <span className={cn('ew-figures', on ? 'font-medium text-ink-muted' : '')}>{t.count}</span> : null}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

/** The bar under the tabs: search, filters, and what is on the right. */
export function Toolbar({
  search,
  onSearch,
  placeholder,
  children,
  end,
}: {
  search?: string;
  onSearch?: (s: string) => void;
  placeholder?: string;
  children?: ReactNode;
  end?: ReactNode;
}): ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-2 px-6 py-2.5">
      {onSearch !== undefined ? (
        <InputGroup className="h-[34px] w-[300px] rounded-[9px]">
          <InputGroupAddon>
            <Search aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            aria-label={placeholder ?? 'Search'}
            placeholder={placeholder}
            value={search ?? ''}
            onChange={(e) => {
              onSearch(e.target.value);
            }}
          />
        </InputGroup>
      ) : null}
      {children}
      <span className="flex-1" />
      {end}
    </div>
  );
}

/** A filter that is on: its words, and a button to take it off. */
export function FilterChip({ children, onRemove }: { children: ReactNode; onRemove: () => void }): ReactElement {
  return (
    <span className="inline-flex h-[34px] items-center rounded-[9px] bg-thread-soft pl-[11px] pr-1 font-medium text-attention">
      {children}
      <button
        type="button"
        aria-label="Remove filter"
        onClick={onRemove}
        className="ml-1 grid size-[22px] place-items-center rounded-md hover:bg-brand-soft"
      >
        ×
      </button>
    </span>
  );
}

/** The dashed button that adds a filter. */
export const addFilterClass = 'h-[34px] rounded-[9px] border-dashed border-rule-strong px-[11px] font-normal text-ink-muted';

export interface Column<T> {
  readonly key: string;
  readonly label: string;
  readonly numeric?: boolean;
  readonly width?: string;
  readonly cell: (row: T) => ReactNode;
}

/** A list as the product draws one: banded head, 45 px rows, the open row marked in amber. */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading = false,
  marked,
  minWidth = 900,
  label,
}: {
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  /** Its rows are on their way: the table shows its columns and the shape of a few rows. */
  loading?: boolean;
  marked?: (row: T) => boolean;
  minWidth?: number;
  label: string;
}): ReactElement {
  return (
    <div className="min-h-0 overflow-auto">
      <table aria-label={label} className="w-full border-collapse text-sm" style={{ minWidth }}>
        <thead className="sticky top-0 z-10 bg-head-band">
          <tr>
            {columns.map((c, i) => (
              <th
                key={c.key}
                scope="col"
                style={c.width !== undefined ? { width: c.width } : undefined}
                className={cn(
                  'h-10 border-y border-hairline px-3 text-left text-[13px] font-normal text-ink-muted',
                  i === 0 && 'pl-6',
                  i === columns.length - 1 && 'pr-6',
                  c.numeric === true && 'text-right',
                )}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const m = marked?.(r) === true;
            return (
              <tr key={rowKey(r)} className={cn('h-[52px] transition-colors hover:bg-sunken', m && 'bg-row-open hover:bg-row-open')}>
                {columns.map((c, i) => (
                  <td
                    key={c.key}
                    className={cn(
                      'border-b border-neutral-soft px-3 py-2',
                      i === 0 && 'pl-6',
                      i === 0 && m && 'shadow-[inset_3px_0_0_var(--color-dot-attention)]',
                      i === columns.length - 1 && 'pr-6',
                      c.numeric === true && 'ew-figures text-right',
                    )}
                  >
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            );
          })}
          {loading
            ? times(8).map((n) => (
                <tr key={n} aria-hidden className="h-[52px]">
                  {columns.map((c, i) => (
                    <td
                      key={c.key}
                      className={cn('border-b border-neutral-soft px-3 py-2', i === 0 && 'pl-6', i === columns.length - 1 && 'pr-6')}
                    >
                      <TextSkeleton className={cn(skeletonWidth(n + i), c.numeric === true && 'ml-auto w-8')} />
                    </td>
                  ))}
                </tr>
              ))
            : null}
        </tbody>
      </table>
      {loading ? (
        <span role="status" className="sr-only">
          Loading {label.toLowerCase()}
        </span>
      ) : null}
    </div>
  );
}

/** The line under a list: how many, and a quiet note. */
export function ListFooter({ left, right }: { left: ReactNode; right?: ReactNode }): ReactElement {
  return (
    <div className="flex flex-wrap justify-between gap-2 px-6 py-3 text-[13px] text-ink-muted">
      <span>{left}</span>
      {right !== undefined ? <span>{right}</span> : null}
    </div>
  );
}
