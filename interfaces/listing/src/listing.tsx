import { Button, cn, InputGroup, InputGroupAddon, InputGroupInput, OptionSelect, StatusBadge } from '@ew/ui/components';
import { Photo, type RowOf, type ViewProps } from '@ew/ui/interface-kit';
import { Search } from 'lucide-react';
import { useMemo, useRef, useState, type ReactElement } from 'react';
import { Detail } from './detail';
import type manifest from './manifest';

export type Props = ViewProps<typeof manifest>;
export type Row = RowOf<typeof manifest>;
const ANY = '~any';

/** "3 bedrooms": a number with what its field is called. */
export const counted = (n: number, name: string): string => {
  const word = name.toLowerCase();
  return `${String(n)} ${n === 1 ? word.replace(/s$/, '') : word}`;
};
const facts = (p: Props, r: Row): string =>
  [
    ...(r.cells.size !== undefined ? [counted(r.cells.size, p.names['size'] ?? '')] : []),
    ...p.extra.flatMap((f) => {
      const v = r.extra[f.key];
      return v === undefined || v === '' ? [] : [f.number ? counted(Number(v), f.label) : `${f.label}: ${v.toLowerCase()}`];
    }),
  ].join(', ');

export function Listing(p: Props): ReactElement {
  const { rows, options, names, noun, client } = p;
  const [search, setSearch] = useState('');
  const [place, setPlace] = useState(ANY);
  const [size, setSize] = useState(0);
  const [cheapest, setCheapest] = useState(true);
  const [at, setAt] = useState<string>();
  const page = useRef<HTMLDivElement>(null);
  const places = useMemo(() => [...new Set(rows.flatMap((r) => (r.cells.place === undefined ? [] : [r.cells.place])))].sort(), [rows]);
  const sizes = useMemo(
    () => [...new Set(rows.flatMap((r) => (r.cells.size === undefined ? [] : [r.cells.size])))].sort((a, b) => a - b).slice(1),
    [rows],
  );
  const seen = rows
    .filter(
      (r) =>
        (place === ANY || r.cells.place === place) &&
        (r.cells.size ?? 0) >= size &&
        `${r.cells.title ?? ''} ${r.cells.place ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => (cheapest ? 1 : -1) * ((a.cells.price ?? 0) - (b.cells.price ?? 0)));
  const split = options.layout === 'split';
  const open = split ? (seen.find((r) => r.id === at) ?? seen[0]) : rows.find((r) => r.id === at);
  const go = (id: string | undefined): void => {
    setAt(id);
    page.current?.scrollTo(0, 0);
  };

  if (!split && open)
    return (
      <div ref={page} className="@container h-full overflow-auto bg-paper">
        <Detail
          key={open.id}
          {...p}
          row={open}
          onBack={() => {
            go(undefined);
          }}
        />
      </div>
    );
  const cards = seen.map((r) => {
    const One = options.layout === 'gallery' ? Card : Line;
    return (
      <One
        key={r.id}
        p={p}
        r={r}
        on={split && open?.id === r.id}
        tight={split}
        onOpen={() => {
          go(r.id);
        }}
      />
    );
  });
  return (
    <div ref={page} className={cn('@container h-full overflow-auto bg-paper', split && 'lg:flex lg:flex-col lg:overflow-hidden')}>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 px-4 pt-6 pb-5 sm:px-8">
        <h1 className="text-[28px] font-semibold leading-tight tracking-tight">
          {seen.length} {(seen.length === 1 ? noun.one : noun.many).toLowerCase()} at {client}
        </h1>
        {options.filters ? (
          <div className="grid w-full grid-cols-2 gap-2.5 @3xl:flex @3xl:w-auto">
            <InputGroup className="!h-10 @3xl:w-52">
              <InputGroupAddon>
                <Search aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="Search"
                placeholder="Search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                }}
              />
            </InputGroup>
            {places.length > 1 ? (
              <OptionSelect
                aria-label={names['place'] ?? 'Place'}
                className="!h-10 w-full @3xl:w-40"
                value={place}
                onValueChange={setPlace}
                options={[
                  { value: ANY, label: `Any ${(names['place'] ?? 'place').toLowerCase()}` },
                  ...places.map((x) => ({ value: x, label: x })),
                ]}
              />
            ) : null}
            {sizes.length > 0 ? (
              <OptionSelect
                aria-label={names['size'] ?? 'Size'}
                className="!h-10 w-full @3xl:w-40"
                value={String(size)}
                onValueChange={(v) => {
                  setSize(Number(v));
                }}
                options={[
                  { value: '0', label: `Any ${(names['size'] ?? 'size').toLowerCase()}` },
                  ...sizes.map((n) => ({ value: String(n), label: `${String(n)} or more` })),
                ]}
              />
            ) : null}
            <OptionSelect
              aria-label="Order"
              className="!h-10 w-full @3xl:w-40"
              value={cheapest ? 'low' : 'high'}
              onValueChange={(v) => {
                setCheapest(v === 'low');
              }}
              options={[
                { value: 'low', label: 'Lowest price' },
                { value: 'high', label: 'Highest price' },
              ]}
            />
          </div>
        ) : null}
      </div>
      {seen.length === 0 ? (
        <div className="px-8 py-20 text-center">
          <p className="text-lg font-semibold">{rows.length === 0 ? `No ${noun.many.toLowerCase()} to show yet` : 'Nothing matches'}</p>
          {rows.length > 0 ? (
            <Button
              variant="outline"
              className="mt-4"
              onClick={() => {
                setSearch('');
                setPlace(ANY);
                setSize(0);
              }}
            >
              Clear the filters
            </Button>
          ) : null}
        </div>
      ) : split ? (
        <div className="grid min-h-0 flex-1 border-t border-rule lg:grid-cols-[21rem_minmax(0,1fr)]">
          <div className="flex gap-2 overflow-auto p-3 lg:flex-col">{cards}</div>
          <div className="@container min-h-0 overflow-auto border-rule lg:border-l">
            {open ? <Detail key={open.id} {...p} row={open} /> : null}
          </div>
        </div>
      ) : options.layout === 'gallery' ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-x-6 gap-y-9 px-4 pb-12 sm:px-8">{cards}</div>
      ) : (
        <div className="flex flex-col divide-y divide-rule px-4 pb-12 sm:px-8">{cards}</div>
      )}
    </div>
  );
}

interface CardProps {
  readonly p: Props;
  readonly r: Row;
  readonly on: boolean;
  readonly tight: boolean;
  readonly onOpen: () => void;
}
const pictured = (p: Props): boolean => p.options.pictures && p.fitted('photos');

function Card({ p, r, onOpen }: CardProps): ReactElement {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex flex-col rounded-xl text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {pictured(p) ? (
        <span className="relative block aspect-[3/2] w-full overflow-hidden rounded-xl bg-sunken">
          <Photo id={r.cells.photos?.[0]} large className="transition-transform duration-300 group-hover:scale-[1.025]" />
          <Labels r={r} className="absolute top-3 left-3" />
        </span>
      ) : (
        <Labels r={r} className="mb-1" />
      )}
      <span className="mt-3 flex w-full items-baseline justify-between gap-3 text-[17px] font-semibold">
        <span className="truncate">{r.cells.title}</span>
        <span className="ew-figures shrink-0">{p.money(r.cells.price)}</span>
      </span>
      <span className="mt-0.5 flex w-full justify-between gap-3 text-[15px] text-ink-muted">
        <span className="truncate">{r.cells.place}</span>
        <span className="shrink-0">{p.options.per}</span>
      </span>
      <span className="mt-0.5 text-[15px] text-ink-muted">{facts(p, r)}</span>
    </button>
  );
}

function Labels({ r, className }: { r: Row; className: string }): ReactElement | null {
  if (r.labels.length === 0) return null;
  return (
    <span className={cn('flex flex-wrap gap-1.5', className)}>
      {r.labels.map((l) => (
        <span key={l} className="rounded-md bg-paper px-2 py-1 text-[13px] font-medium text-ink">
          {l}
        </span>
      ))}
    </span>
  );
}

/** One in a list: wide with everything on it, or tight beside the one that is open. */
function Line({ p, r, on, tight, onOpen }: CardProps): ReactElement {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={tight ? on : undefined}
      className={cn(
        'flex shrink-0 items-center gap-4 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
        tight ? 'w-72 rounded-xl p-2 hover:bg-sunken lg:w-full' : 'py-5',
        on && 'bg-thread-soft hover:bg-thread-soft',
      )}
    >
      {pictured(p) ? (
        <span className={cn('block shrink-0 overflow-hidden rounded-lg', tight ? 'size-[72px]' : 'aspect-[3/2] w-32 sm:w-60')}>
          <Photo id={r.cells.photos?.[0]} />
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate font-semibold', tight ? 'text-base' : 'text-xl')}>{r.cells.title}</span>
        <span className="block truncate text-[15px] text-ink-muted">
          {tight ? r.cells.place : [r.cells.place, facts(p, r)].filter(Boolean).join('. ')}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-2 text-[15px]">
          {tight ? <span className="ew-figures font-medium">{p.money(r.cells.price)}</span> : null}
          {r.labels.map((l) => (
            <StatusBadge key={l} tone="attention">
              {l}
            </StatusBadge>
          ))}
        </span>
      </span>
      {tight ? null : (
        <span className="shrink-0 text-right">
          <span className="ew-figures block text-lg font-semibold">{p.money(r.cells.price)}</span>
          <span className="text-[15px] text-ink-muted">{p.options.per}</span>
        </span>
      )}
    </button>
  );
}
