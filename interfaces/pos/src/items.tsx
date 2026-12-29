import { Button, cn } from '@ew/ui/components';
import { Photo } from '@ew/ui/interface-kit';
import { Plus } from 'lucide-react';
import type { ReactElement } from 'react';
import type { Props, Row } from './pos';

interface ItemsProps {
  readonly p: Props;
  readonly cart: Readonly<Record<string, number>>;
  /** The item a rule just stopped. */
  readonly said: string | undefined;
  readonly onAdd: (r: Row) => void;
}
const LOW = 5;

export function Items({ rows, ...o }: ItemsProps & { readonly rows: readonly Row[] }): ReactElement {
  const { options, fitted } = o.p;
  if (options.layout === 'rows') return <Table rows={rows} {...o} />;
  const pictures = options.layout === 'pictures' && fitted('photos');
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
      {rows.map((r) => (
        <Tile key={r.id} r={r} pictures={pictures} {...o} />
      ))}
    </div>
  );
}

function Count({ n }: { n: number }): ReactElement | null {
  if (n === 0) return null;
  return (
    <span className="ew-figures grid h-7 min-w-7 place-items-center rounded-full bg-primary px-2 text-[15px] font-semibold text-primary-ink">
      {n}
    </span>
  );
}

function Tile({ p, r, cart, said, onAdd, pictures }: ItemsProps & { readonly r: Row; readonly pictures: boolean }): ReactElement {
  const n = cart[r.id] ?? 0;
  const left = r.cells.stock === undefined ? undefined : r.cells.stock - n;
  const none = left !== undefined && left <= 0;
  return (
    <button
      type="button"
      onClick={() => {
        onAdd(r);
      }}
      className={cn(
        'relative flex flex-col overflow-hidden rounded-xl border bg-paper text-left outline-none transition-[border-color,transform] active:scale-[.985] focus-visible:ring-3 focus-visible:ring-ring/50',
        n > 0 ? 'border-primary' : 'border-rule hover:border-rule-strong',
      )}
    >
      {pictures ? (
        <span className={cn('block aspect-[4/3] w-full overflow-hidden', none && n === 0 && 'opacity-40 grayscale')}>
          <Photo id={r.cells.photos?.[0]} />
        </span>
      ) : null}
      <span className="absolute top-2 right-2">
        <Count n={n} />
      </span>
      <span className={cn('flex w-full flex-1 flex-col p-3', !pictures && 'min-h-28')}>
        <span className={cn('line-clamp-2 text-base font-semibold leading-snug', !pictures && 'pr-7')}>{r.cells.name}</span>
        {p.extra.map((f) => (
          <span key={f.key} className="truncate text-sm text-ink-muted">
            {r.extra[f.key]}
          </span>
        ))}
        <span className="mt-auto flex flex-wrap items-baseline justify-between gap-x-2 pt-1 whitespace-nowrap">
          <span className="ew-figures text-[15px]">{p.money(r.cells.price)}</span>
          {left !== undefined ? (
            <span className={cn('text-sm', none || said === r.id ? 'text-refused' : left < LOW ? 'text-attention' : 'text-ink-muted')}>
              {none ? 'None left' : `${String(left)} left`}
            </span>
          ) : null}
        </span>
      </span>
    </button>
  );
}

function Table({ p, rows, cart, onAdd }: ItemsProps & { readonly rows: readonly Row[] }): ReactElement {
  const head = 'py-2.5 pl-4 font-normal';
  return (
    <div className="overflow-hidden rounded-xl border border-rule bg-paper">
      <table className="w-full text-[15px]">
        <thead>
          <tr className="border-b border-rule text-left text-sm text-ink-muted">
            {p.fitted('code') ? <th className={cn(head, 'max-sm:hidden')}>{p.names['code']}</th> : null}
            <th className={head}>{p.names['name']}</th>
            {p.extra.map((f) => (
              <th key={f.key} className={cn(head, 'max-md:hidden')}>
                {f.label}
              </th>
            ))}
            {p.fitted('stock') ? <th className={cn(head, 'text-right max-sm:hidden')}>Left</th> : null}
            <th className={cn(head, 'text-right')}>Price</th>
            <th className="w-24 pr-4">
              <span className="sr-only">Add</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const n = cart[r.id] ?? 0;
            const left = (r.cells.stock ?? 0) - n;
            return (
              <tr
                key={r.id}
                onClick={() => {
                  onAdd(r);
                }}
                className={cn('cursor-pointer border-b border-hairline last:border-0 hover:bg-sunken', n > 0 && 'bg-row-open')}
              >
                {p.fitted('code') ? <td className="ew-figures py-2 pl-4 text-ink-muted max-sm:hidden">{r.cells.code}</td> : null}
                <td className="py-2 pl-4 font-medium">{r.cells.name}</td>
                {p.extra.map((f) => (
                  <td key={f.key} className="py-2 pl-4 text-ink-muted max-md:hidden">
                    {r.extra[f.key]}
                  </td>
                ))}
                {p.fitted('stock') ? (
                  <td className={cn('ew-figures py-2 pl-4 text-right max-sm:hidden', left <= 0 ? 'text-refused' : 'text-ink-muted')}>
                    {left}
                  </td>
                ) : null}
                <td className="ew-figures py-2 pl-4 text-right whitespace-nowrap">{p.money(r.cells.price)}</td>
                <td className="py-2 pr-3 pl-3">
                  <span className="flex items-center justify-end gap-2">
                    <Count n={n} />
                    <Button
                      size="icon"
                      variant="outline"
                      aria-label={`Add ${r.cells.name ?? ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onAdd(r);
                      }}
                    >
                      <Plus aria-hidden />
                    </Button>
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
