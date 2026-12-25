import {
  Button,
  ButtonGroup,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Tabs,
  TabsList,
  TabsTrigger,
  cn,
} from '@ew/ui/components';
import { Check, ChevronLeft, ChevronRight, Circle, MoreHorizontal, type LucideIcon } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router';
import { PersonAvatar } from './identity';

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
