import { cn } from '@ew/ui/components';
import type { ViewProps } from '@ew/ui/interface-kit';
import { useRef, useState, type ReactElement } from 'react';
import { Ask, type Unit } from './ask';
import type manifest from './manifest';

const reduced = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The building from the street. A place with the light on is free; pressing it shows its price and a form to ask for it. */
export function Building({ rows, options, send, client, money, fitted, today }: ViewProps<typeof manifest>): ReactElement {
  const prices = rows.flatMap((r) => (r.price === undefined ? [] : [r.price]));
  const top = Math.max(0, ...prices);
  const low = Math.min(top, ...prices);
  const [cap, setCap] = useState<number>();
  const [picked, setPicked] = useState<string>();
  const form = useRef<HTMLDivElement>(null);
  const limit = Math.min(cap ?? top, top);
  const inBudget = (r: Unit): boolean => r.free && (r.price ?? 0) <= limit;
  const open = rows.filter(inBudget);
  const unit = rows.find((r) => r.id === picked) ?? open[0] ?? rows[0];
  const levels = [...new Set(rows.map((r) => r.level ?? 0))].sort((a, b) => b - a);
  const Place = options.drawn === 'lockers' ? Shutter : Windows;

  const choose = (id: string): void => {
    setPicked(id);
    if (window.innerWidth < 1024)
      requestAnimationFrame(() => {
        form.current?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth' });
      });
  };

  return (
    <div className="grid min-h-full bg-[var(--sky)] lg:grid-cols-[minmax(0,1fr)_25rem]">
      <div className="flex min-w-0 flex-col justify-end overflow-hidden px-4 pt-7 sm:px-8">
        <div className="mx-auto mb-2 flex w-full max-w-[860px] flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <h1 className="text-[clamp(1.9rem,3.6vw,3.1rem)] font-semibold leading-[1.05] tracking-tight text-ink">
            {open.length} free <span className="block text-ink-muted">at {client}</span>
          </h1>
          {options.budget && top > low ? (
            <label className="flex w-60 flex-col gap-2 text-[15px] text-ink">
              <span>
                Up to <strong className="ew-figures font-semibold">{money(limit)}</strong>
              </span>
              <input
                type="range"
                min={low}
                max={top}
                step={(top - low) / 20}
                value={limit}
                onChange={(e) => {
                  setCap(Number(e.target.value));
                }}
                className="h-6 w-full accent-primary"
              />
            </label>
          ) : null}
        </div>
        <div className="mx-auto w-full max-w-[860px]">
          <Roof plain={options.drawn === 'lockers'} />
          <div className="bg-[var(--wall)] px-2.5 pt-3 shadow-[inset_-26px_0_0_color-mix(in_oklab,var(--wall-deep)_22%,transparent)] sm:px-5 sm:pr-10">
            {levels.map((n) => (
              <div key={n} className="border-b-[5px] border-[color-mix(in_oklab,var(--wall)_72%,var(--wall-deep))] pb-2.5 pt-1.5 sm:pb-3">
                <div className="flex gap-1.5 sm:gap-3">
                  {rows
                    .filter((r) => (r.level ?? 0) === n)
                    .map((r) => (
                      <Place
                        key={r.id}
                        r={r}
                        ok={inBudget(r)}
                        on={unit?.id === r.id}
                        onPick={() => {
                          choose(r.id);
                        }}
                      />
                    ))}
                </div>
              </div>
            ))}
            <Entrance name={client} />
          </div>
        </div>
        <div className="-mx-4 h-9 bg-[var(--road)] sm:-mx-8" />
      </div>
      <div ref={form} className="bg-paper">
        {unit ? <Ask key={unit.id} unit={unit} options={options} money={money} sized={fitted('size')} today={today} send={send} /> : null}
      </div>
    </div>
  );
}

interface PlaceProps {
  readonly r: Unit;
  readonly ok: boolean;
  readonly on: boolean;
  readonly onPick: () => void;
}
const said = ({ r, ok }: PlaceProps): string => `${r.name ?? 'Place'}, ${ok ? 'free' : r.free ? 'over budget' : 'taken'}`;
const FRAME = 'group min-w-0 basis-0 rounded-md p-1 text-center outline-none focus-visible:ring-4 focus-visible:ring-paper';
const NAME = 'mt-1 block truncate text-[12px] font-semibold sm:text-[13px]';

/** One flat: a window for each of its rooms, lit when nobody lives there. */
function Windows(p: PlaceProps): ReactElement {
  const { r, ok, on, onPick } = p;
  const n = Math.max(1, Math.min(4, Math.round(r.size ?? 1)));
  return (
    <button type="button" onClick={onPick} aria-pressed={on} aria-label={said(p)} style={{ flexGrow: n + 0.6 }} className={FRAME}>
      <span className="flex gap-[3px] sm:gap-1.5">
        {Array.from({ length: n }, (_, i) => (
          <span
            key={i}
            className={cn(
              'relative block h-[clamp(32px,5.3vh,60px)] flex-1 overflow-hidden rounded-t-[3px] border-[3px] transition-[background-color,border-color,transform] duration-200',
              on ? '-translate-y-0.5 border-white' : 'border-[color-mix(in_oklab,var(--wall-deep)_70%,transparent)]',
              ok ? 'bg-[var(--lit)] group-hover:border-white' : 'bg-[var(--glass)]',
            )}
          >
            <span className={cn('absolute inset-x-0 top-1/2 h-[2px]', ok ? 'bg-[#c98f2c]/50' : 'bg-black/25')} />
            {ok ? null : <span className="absolute inset-y-0 left-0 w-2/5 bg-white/12" />}
          </span>
        ))}
      </span>
      <span className={cn('block h-[5px] rounded-b-sm', on ? 'bg-white' : 'bg-[color-mix(in_oklab,var(--wall-deep)_70%,transparent)]')} />
      <span className={cn(NAME, ok ? 'text-white' : 'text-white/90')}>{r.name}</span>
    </button>
  );
}

/** One locker: rolled up when it is free, down and locked when it is not. */
function Shutter(p: PlaceProps): ReactElement {
  const { r, ok, on, onPick } = p;
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={on}
      aria-label={said(p)}
      style={{ flexGrow: Math.sqrt(r.size ?? 4) }}
      className={FRAME}
    >
      <span
        className={cn(
          'relative block h-[clamp(64px,12vh,118px)] overflow-hidden border-[3px] border-b-0',
          on ? 'border-white' : 'border-[var(--wall-deep)]',
          ok ? 'bg-[var(--lit)]' : 'bg-[var(--glass)]',
        )}
      >
        <span
          style={{
            height: ok ? (on ? '16%' : '34%') : '100%',
            backgroundImage: 'repeating-linear-gradient(180deg,rgb(255 255 255/.16) 0 2px,transparent 2px 9px)',
          }}
          className="absolute inset-x-0 top-0 block border-b-4 border-[var(--wall-deep)] bg-[color-mix(in_oklab,var(--wall)_60%,#8b95a0)] transition-[height] duration-300"
        />
        {ok ? null : <span className="absolute bottom-2 left-1/2 size-2.5 -translate-x-1/2 rounded-sm bg-[var(--lit)]" />}
      </span>
      <span className={cn(NAME, ok ? 'text-white' : 'text-white/90')}>{r.name}</span>
    </button>
  );
}

function Roof({ plain }: { plain: boolean }): ReactElement {
  if (plain) return <div aria-hidden className="h-14" />;
  return (
    <div aria-hidden className="flex h-14 items-end px-[7%]">
      <span className="h-10 w-12 rounded-t-lg bg-[var(--wall-deep)]" />
      <span className="ml-1.5 h-8 w-10 rounded-t-lg bg-[var(--wall-deep)]" />
      <span className="flex-1" />
      <span className="h-9 w-24 bg-[color-mix(in_oklab,var(--wall)_86%,var(--wall-deep))]" />
    </div>
  );
}

function Entrance({ name }: { name: string }): ReactElement {
  return (
    <div aria-hidden className="relative flex h-[88px] items-end justify-center gap-6">
      <Tree className="absolute -left-3 bottom-0 h-20 sm:-left-8 sm:h-24" />
      <div className="flex flex-col items-center">
        <span className="mb-1.5 max-w-60 truncate rounded-[4px] bg-paper px-3 py-1 text-[13px] font-semibold text-ink">{name}</span>
        <span className="flex h-14 gap-1 bg-[var(--wall-deep)] px-1.5 pt-1.5">
          <span className="w-8 bg-[var(--lit)]/85" />
          <span className="w-8 bg-[var(--lit)]/85" />
        </span>
      </div>
      <Tree className="absolute -right-3 bottom-0 h-16 sm:-right-14 sm:h-20" />
    </div>
  );
}

function Tree({ className }: { className: string }): ReactElement {
  return (
    <svg viewBox="0 0 120 150" className={className}>
      <path d="M57 150V92L38 74M60 104l24-26M57 92V60" stroke="#5a4636" strokeWidth="6" fill="none" strokeLinecap="round" />
      <path d="M8 66c-6-16 12-24 22-20 4-16 30-20 38-8 14-8 34 2 32 16 16 2 16 20 2 22-22 4-72 4-94-10z" fill="var(--leaf)" />
    </svg>
  );
}
