/**
 * The console's building blocks, drawn with the same shadcn parts and the same classes as the
 * product's list and record pages (apps/web), so the console looks like EpochWeave, not a second app.
 */
import {
  Avatar,
  AvatarFallback,
  Button,
  ButtonGroup,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  SimpleDialog,
  Spinner,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
  cn,
  formatDate,
} from '@ew/ui/components';
import { Check, ChevronLeft, ChevronRight, Circle, MoreHorizontal, Search, type LucideIcon } from 'lucide-react';
import { useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router';
import { describeError } from './api';

// --- Marks, avatars, pills ------------------------------------------------------------------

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

// --- Pages ------------------------------------------------------------------------------------

export function ErrorNote({ error }: { error: unknown }): ReactElement {
  return (
    <p role="alert" className="rounded-lg bg-refused-soft px-3 py-2 text-sm text-refused">
      {describeError(error)}
    </p>
  );
}

export function Loading({ label }: { label?: string }): ReactElement {
  return (
    <div role="status" className="flex items-center gap-2 px-6 py-6 text-ink-muted">
      <Spinner />
      <span className="sr-only">{label ?? 'Loading'}</span>
    </div>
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
  marked,
  minWidth = 900,
  label,
}: {
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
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
        </tbody>
      </table>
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

// --- Record pages -----------------------------------------------------------------------------

export interface Crumb {
  readonly label: string;
  readonly to?: string;
}

/** A record page's header: breadcrumb with position, title with its status, and the action bar. */
export function RecordHeader({
  crumbs,
  title,
  status,
  actions,
  position,
}: {
  crumbs: readonly Crumb[];
  title: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
  position?: { label: string; prev?: string | undefined; next?: string | undefined };
}): ReactElement {
  return (
    <header className="flex flex-col gap-1.5 border-b border-hairline px-6 pb-3 pt-2.5">
      <div className="flex min-h-[26px] items-center gap-2 text-[13px] text-ink-muted">
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5">
          {crumbs.map((c, i) => (
            <span key={`${c.label}-${String(i)}`} className="flex min-w-0 items-center gap-1.5">
              {i > 0 ? <span aria-hidden>/</span> : null}
              {c.to !== undefined ? (
                <Link to={c.to} className="hover:text-ink hover:underline">
                  {c.label}
                </Link>
              ) : (
                <span className="truncate text-ink">{c.label}</span>
              )}
            </span>
          ))}
        </nav>
        {position !== undefined ? (
          <span className="flex items-center gap-2">
            <span className="ew-figures">{position.label}</span>
            <span className="flex gap-1.5">
              <Step to={position.prev} label="Previous">
                <ChevronLeft aria-hidden />
              </Step>
              <Step to={position.next} label="Next">
                <ChevronRight aria-hidden />
              </Step>
            </span>
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-[1_1_15rem] items-center gap-3">
          <h1 className="min-w-0 truncate text-2xl font-semibold tracking-tight text-ink">{title}</h1>
          {status}
        </div>
        {actions}
      </div>
    </header>
  );
}

function Step({ to, label, children }: { to: string | undefined; label: string; children: ReactNode }): ReactElement {
  return (
    <Button
      asChild={to !== undefined}
      variant="outline"
      size="icon-xs"
      className="size-[26px] rounded-[7px] text-ink-muted"
      disabled={to === undefined}
      aria-label={label}
    >
      {to !== undefined ? <Link to={to}>{children}</Link> : children}
    </Button>
  );
}

export interface Action {
  readonly label: string;
  readonly icon?: LucideIcon;
  readonly onSelect: () => void;
  readonly tone?: 'primary' | 'danger';
  readonly disabled?: boolean;
}

/** The record's action bar: the main action in amber, then the others, then More. */
export function ActionBar({ actions, more }: { actions: readonly Action[]; more?: readonly Action[] }): ReactElement {
  return (
    <ButtonGroup aria-label="Actions">
      {actions.map((a) => (
        <Button
          key={a.label}
          variant={a.tone === 'primary' ? 'default' : 'outline'}
          disabled={a.disabled}
          onClick={a.onSelect}
          className={cn(
            'px-3',
            a.tone === 'primary'
              ? 'border-brand bg-brand font-semibold text-brand-ink hover:bg-brand/90 disabled:opacity-60'
              : 'font-medium',
            a.tone === 'danger' && 'text-refused hover:text-refused',
          )}
        >
          {a.icon !== undefined ? <a.icon aria-hidden /> : null}
          {a.label}
        </Button>
      ))}
      {more !== undefined && more.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" aria-label="More actions" className="w-[34px] text-ink-muted">
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {more.map((a) => (
              <DropdownMenuItem
                key={a.label}
                disabled={a.disabled}
                onSelect={a.onSelect}
                className={a.tone === 'danger' ? 'text-refused' : undefined}
              >
                {a.icon !== undefined ? <a.icon aria-hidden /> : null}
                {a.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </ButtonGroup>
  );
}

/** The record page's body: the details column and the main area. */
export function RecordBody({ aside, children }: { aside: ReactNode; children: ReactNode }): ReactElement {
  return (
    <div className="flex min-h-0 flex-1 flex-wrap content-start gap-6 px-6 pb-5 pt-4">
      <aside aria-label="Details" className="flex min-w-0 max-w-[320px] flex-[1_1_280px] flex-col gap-3.5">
        {aside}
      </aside>
      <div className="flex min-w-0 flex-[1_1_480px] flex-col gap-3.5">{children}</div>
    </div>
  );
}

/** A group in the details column: a heading over its rows, ruled off from the group above. */
export function DetailSection({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section className="flex flex-col gap-0.5 border-t border-hairline pt-3 first:border-t-0 first:pt-0">
      <h2 className="px-2.5 pb-1 font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

/** A label and its value. */
export function FieldRow({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <div className="grid grid-cols-[116px_minmax(0,1fr)] items-center rounded-[9px] px-2.5 py-1.5 hover:bg-sunken">
      <span className="truncate pr-2 text-ink-muted">{label}</span>
      <span className="min-w-0">{children}</span>
    </div>
  );
}

export interface StepItem {
  readonly label: string;
  readonly note?: string | undefined;
  readonly state: 'done' | 'here' | 'next';
  /** A box under the current step: a heading and lines, each done or still to do. */
  readonly box?: { readonly title: string; readonly lines: readonly { readonly text: string; readonly ok: boolean | 'no' }[] } | undefined;
}

/** Steps as the product's stage list: done in ink, the current one ringed in amber. */
export function StepList({ label, steps }: { label: string; steps: readonly StepItem[] }): ReactElement {
  return (
    <ol aria-label={label} className="flex flex-col px-2.5 pt-1">
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        return (
          <li
            key={s.label}
            aria-current={s.state === 'here' ? 'step' : undefined}
            className="grid grid-cols-[1.125rem_minmax(0,1fr)] gap-x-3"
          >
            <span className="flex flex-col items-center">
              <span
                aria-hidden
                className={cn(
                  'grid size-[1.125rem] shrink-0 place-items-center rounded-full',
                  s.state === 'done' && 'bg-ink text-paper',
                  s.state === 'here' && 'border-[5px] border-brand bg-paper',
                  s.state === 'next' && 'border-[1.5px] border-rule-strong bg-paper',
                )}
              >
                {s.state === 'done' ? <Check className="size-2.5" strokeWidth={3} /> : null}
              </span>
              {!last ? <span aria-hidden className={cn('w-0.5 flex-1', s.state === 'done' ? 'bg-ink' : 'bg-rule')} /> : null}
            </span>
            <div className={cn('min-w-0', !last ? 'pb-3' : '')}>
              <p
                className={cn(
                  'leading-[1.125rem]',
                  s.state === 'here' ? 'font-semibold text-ink' : s.state === 'done' ? 'font-medium text-ink' : 'text-ink-muted',
                )}
              >
                {s.label}
              </p>
              {s.note !== undefined ? <p className="text-xs text-ink-muted">{s.note}</p> : null}
              {s.box !== undefined ? (
                <div className="mt-2 flex flex-col gap-1 rounded-lg border border-brand/50 bg-brand-soft/60 px-2.5 py-2 text-xs">
                  <p className="font-semibold text-attention">{s.box.title}</p>
                  <ul className="flex flex-col gap-0.5">
                    {s.box.lines.map((l) => (
                      <li key={l.text} className={cn('flex items-start gap-1.5', l.ok === true ? 'text-settled' : 'text-attention')}>
                        {l.ok === true ? (
                          <Check aria-hidden className="mt-0.5 size-3 shrink-0" strokeWidth={3} />
                        ) : l.ok === 'no' ? (
                          <span aria-hidden className="mt-px w-3 shrink-0 text-center leading-none">
                            ×
                          </span>
                        ) : (
                          <Circle aria-hidden className="mt-0.5 size-3 shrink-0" />
                        )}
                        <span>{l.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** The record's tabs. */
export function RecordTabs<K extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: readonly { key: K; label: string }[];
  value: K;
  onChange: (k: K) => void;
}): ReactElement {
  return (
    <Tabs
      value={value}
      onValueChange={(v) => {
        onChange(v as K);
      }}
      className="min-w-0"
    >
      <TabsList
        variant="line"
        aria-label="Sections"
        className="h-auto w-full justify-start gap-0.5 rounded-none border-b border-hairline p-0"
      >
        {tabs.map((t) => (
          <TabsTrigger
            key={t.key}
            value={t.key}
            className="h-auto flex-none rounded-none px-3 py-[9px] text-sm font-normal text-ink-muted data-active:font-semibold data-active:text-ink pointer-coarse:min-h-10"
          >
            {t.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/** Figures in a row of soft tiles. */
export function Tiles({ items }: { items: readonly { label: string; value: ReactNode; note?: ReactNode }[] }): ReactElement {
  return (
    <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {items.map((t) => (
        <div key={t.label} className="rounded-[10px] bg-sunken px-3 py-2.5">
          <dt className="truncate text-xs text-ink-muted">{t.label}</dt>
          <dd className="ew-figures mt-0.5 truncate text-[18px] font-semibold text-ink">{t.value}</dd>
          {t.note !== undefined ? <dd className="truncate text-xs text-ink-muted">{t.note}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

/** A block in the main area: a small heading, and something on its right. */
export function Block({ title, end, children }: { title: string; end?: ReactNode; children: ReactNode }): ReactElement {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-sm font-semibold text-ink">{title}</h2>
        {end}
      </div>
      {children}
    </section>
  );
}

/** Rows in a bordered box, with an optional banded footer. */
export function Panel({ children, footer }: { children: ReactNode; footer?: ReactNode }): ReactElement {
  return (
    <div className="overflow-hidden rounded-[10px] border border-hairline">
      <div className="divide-y divide-neutral-soft">{children}</div>
      {footer !== undefined ? (
        <div className="flex justify-between gap-2 border-t border-neutral-soft bg-head-band px-3 py-2 text-[13px] text-ink-muted">
          {footer}
        </div>
      ) : null}
    </div>
  );
}

/** A soft amber note above a page's content: something to weigh before acting. */
export function Callout({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }): ReactElement {
  return (
    <div role="note" className="flex items-start gap-2.5 rounded-[10px] border border-brand/50 bg-brand-soft/60 px-3 py-2.5">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-attention" />
      <div className="flex flex-col gap-0.5 text-attention">
        <p className="font-semibold">{title}</p>
        <div>{children}</div>
      </div>
    </div>
  );
}

export interface ActivityItem {
  readonly key: string;
  readonly who: string;
  readonly staff?: boolean;
  readonly text: ReactNode;
  readonly detail?: ReactNode;
  readonly when: string;
}

/** What happened, newest first, as the product's activity feed. */
export function Activity({ items, empty }: { items: readonly ActivityItem[]; empty?: string }): ReactElement {
  if (items.length === 0) return <p className="text-sm text-ink-muted">{empty ?? 'Nothing yet.'}</p>;
  return (
    <ol className="flex flex-col gap-3">
      {items.map((a) => (
        <li key={a.key} className="grid grid-cols-[26px_minmax(0,1fr)] gap-2.5">
          <PersonAvatar name={a.who} size="act" {...(a.staff !== undefined ? { staff: a.staff } : {})} />
          <div className="min-w-0">
            <p className="text-ink">{a.text}</p>
            {a.detail !== undefined ? <p className="text-[13px] text-neutral-ink">{a.detail}</p> : null}
            <p className="text-xs text-ink-muted">{a.when}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** "10:41", "Yesterday", or the date: how the product says when. */
export function when(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const day = (x: Date) => x.toISOString().slice(0, 10);
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (day(d) === day(now)) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (day(d) === day(yesterday)) return 'Yesterday';
  return formatDate(day(d));
}

// --- Confirming an action ---------------------------------------------------------------------

/** Six boxes for an authenticator code: typing moves on, Backspace moves back, a paste fills all. */
export function CodeBoxes({
  value,
  onChange,
  label = 'Code from your authenticator app',
  large,
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
  large?: boolean;
}): ReactElement {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const id = useId();
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? '');
  const set = (i: number, d: string) => {
    const next = digits.slice();
    next[i] = d;
    onChange(next.join('').slice(0, 6));
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="font-medium text-ink">
        {label}
      </span>
      <div role="group" aria-labelledby={id} className="flex gap-1.5">
        {digits.map((d, i) => (
          <Input
            key={i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            aria-label={`Digit ${String(i + 1)}`}
            inputMode="numeric"
            autoComplete={i === 0 ? 'one-time-code' : 'off'}
            maxLength={1}
            value={d}
            className={cn(
              'rounded-[9px] p-0 text-center font-semibold tabular-nums focus-visible:border-brand focus-visible:ring-brand-soft',
              large === true ? 'h-[50px] w-11 text-xl' : 'h-[46px] w-10 text-lg',
            )}
            onPaste={(e) => {
              const t = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
              if (t !== '') {
                e.preventDefault();
                onChange(t);
                refs.current[Math.min(t.length, 5)]?.focus();
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Backspace' && d === '' && i > 0) refs.current[i - 1]?.focus();
            }}
            onChange={(e) => {
              const ch = e.target.value.replace(/\D/g, '').slice(-1);
              set(i, ch);
              if (ch !== '' && i < 5) refs.current[i + 1]?.focus();
            }}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * Every staff change asks why (the action log keeps it, and the owner may see it), and sensitive
 * ones a fresh 6-digit code.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirm,
  confirmIcon: ConfirmIcon,
  code,
  destructive,
  reasonHint = 'kept in the action log',
  children,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  confirm: string;
  confirmIcon?: LucideIcon;
  code?: boolean;
  destructive?: boolean;
  reasonHint?: string;
  children?: ReactNode;
  onConfirm: (input: { reason: string; code: string }) => Promise<unknown>;
}): ReactElement {
  const [reason, setReason] = useState('');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const reasonId = useId();
  const ready = reason.trim().length >= 5 && (code !== true || /^\d{6}$/.test(value));
  const close = (o: boolean) => {
    if (!o) {
      setReason('');
      setValue('');
      setError(undefined);
    }
    onOpenChange(o);
  };
  return (
    <SimpleDialog
      open={open}
      onOpenChange={close}
      title={<span className="text-lg font-semibold tracking-tight text-ink">{title}</span>}
      description={description}
      actions={
        <>
          <Button
            variant="outline"
            className="h-9 rounded-[9px] px-3.5"
            onClick={() => {
              close(false);
            }}
          >
            Cancel
          </Button>
          <Button
            variant={destructive === true ? 'destructive' : 'default'}
            className={cn(
              'h-9 rounded-[9px] px-3.5 font-semibold',
              destructive === true && 'bg-refused text-white hover:bg-refused/90 disabled:bg-refused/40',
            )}
            disabled={!ready || busy}
            onClick={() => {
              setBusy(true);
              setError(undefined);
              onConfirm({ reason: reason.trim(), code: value })
                .then(() => {
                  close(false);
                })
                .catch((e: unknown) => {
                  setError(e);
                  setValue('');
                })
                .finally(() => {
                  setBusy(false);
                });
            }}
          >
            {ConfirmIcon !== undefined ? <ConfirmIcon aria-hidden /> : null}
            {confirm}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        {children}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={reasonId} className="font-medium text-ink">
            Reason <span className="font-normal text-ink-muted">{reasonHint}</span>
          </label>
          <Textarea
            id={reasonId}
            rows={3}
            value={reason}
            className="resize-none rounded-[9px]"
            onChange={(e) => {
              setReason(e.target.value);
            }}
          />
        </div>
        {code === true ? (
          <div className="flex flex-col gap-1">
            <CodeBoxes value={value} onChange={setValue} />
            <span className="text-[12.5px] text-ink-muted">A new code: each one works once.</span>
          </div>
        ) : null}
        {error !== undefined ? <ErrorNote error={error} /> : null}
      </div>
    </SimpleDialog>
  );
}

// --- Words ------------------------------------------------------------------------------------

/** Staff actions as a verb: "{who} {verb} {target}". */
export const VERBS: Record<string, string> = {
  'staff.createFirstOwner': 'made the first owner',
  'staff.invite': 'invited',
  'staff.acceptInvite': 'set up their account',
  'staff.signIn': 'signed in',
  'staff.setRoles': 'changed the roles of',
  'staff.suspend': 'suspended',
  'staff.restore': 'restored',
  'staff.resetTwoFactor': 'reset two-factor for',
  'client.note': 'added a note on',
  'client.suspend': 'suspended',
  'client.restore': 'restored',
  'support.request': 'asked for support access to',
  'support.read': 'looked inside',
  'module.approve': 'approved',
  'module.reject': 'rejected',
  'module.pull': 'pulled',
  'module.feature': 'featured',
  'module.unfeature': 'stopped featuring',
  'publisher.invite': 'invited publisher',
  'publisher.endorse': 'vouched for',
  'publisher.unverify': 'took verification from',
  'publisher.suspend': 'suspended',
  'publisher.restore': 'restored',
  'publisher.revokeKey': 'revoked a key of',
};

/** What a log entry is about, in a word. */
export function about(targetType: string, action: string): string {
  if (action === 'support.read') return 'under access';
  return { workspace: 'workspace', module: 'module', publisher: 'publisher', staff: 'staff' }[targetType] ?? targetType;
}

/** A module key as people read it: "acme-notes" becomes "Acme notes". */
export function moduleName(key: string): string {
  const s = key.replace(/[-_]/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
