import {
  Button,
  cn,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@ew/ui/components';
import type { RowOf, ViewProps } from '@ew/ui/interface-kit';
import { Search } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Items } from './items';
import type manifest from './manifest';
import { Order } from './order';
import { Pay } from './pay';

export type Props = ViewProps<typeof manifest>;
export type Row = RowOf<typeof manifest>;
const ALL = '~all';

export function Pos(p: Props): ReactElement {
  const { rows, options, words, choices, money, stops, addUp } = p;
  const [group, setGroup] = useState(ALL);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<Readonly<Record<string, number>>>({});
  const [picked, setPicked] = useState<string>();
  const [said, setSaid] = useState<{ readonly id: string; readonly text: string }>();
  const [open, setOpen] = useState(false);
  const [paying, setPaying] = useState(false);
  const kinds = words('customers');
  const customer = picked !== undefined && kinds.includes(picked) ? picked : (kinds[0] ?? '');
  const groups = options.groups ? choices('group') : [];

  const lines = Object.entries(cart).flatMap(([id, quantity]) => {
    const row = rows.find((r) => r.id === id);
    return row && quantity > 0 ? [{ row, quantity }] : [];
  });
  const count = lines.reduce((n, l) => n + l.quantity, 0);
  const totals = addUp(lines, { customer });
  const add = (r: Row): void => {
    const next = (cart[r.id] ?? 0) + 1;
    const stop = stops(r, next);
    setSaid(stop === undefined ? undefined : { id: r.id, text: `${r.cells.name ?? ''}: ${stop}` });
    if (stop === undefined) setCart({ ...cart, [r.id]: next });
  };
  const put = (r: Row, quantity: number): void => {
    setSaid(undefined);
    setCart({ ...cart, [r.id]: Math.max(0, quantity) });
  };
  const seen = rows.filter(
    (r) =>
      (group === ALL || r.cells.group === group) &&
      `${r.cells.name ?? ''} ${r.cells.code ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const order = (
    <Order
      lines={lines}
      totals={totals}
      money={money}
      button={options.button}
      kinds={kinds}
      customer={customer}
      onCustomer={setPicked}
      said={said?.text}
      onAdd={add}
      onPut={put}
      onPay={() => {
        setOpen(false);
        setPaying(true);
      }}
    />
  );
  return (
    <div className="@container relative h-full">
      <div className={cn('flex h-full min-h-0', options.side === 'left' && 'flex-row-reverse')}>
        <section className="flex min-w-0 flex-1 flex-col bg-ground">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 bg-paper px-4 pt-3 sm:px-6">
            <InputGroup className="mb-2 !h-11 w-full text-base sm:w-72">
              <InputGroupAddon>
                <Search aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="Find an item"
                placeholder={p.fitted('code') ? 'Name or code' : 'Find an item'}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                }}
                onKeyDown={(e) => {
                  // A scanner types the code and presses Enter.
                  const [only] = seen;
                  if (e.key !== 'Enter' || !only || search.trim() === '') return;
                  add(seen.find((r) => r.cells.code?.toLowerCase() === search.trim().toLowerCase()) ?? only);
                  setSearch('');
                }}
              />
            </InputGroup>
            {groups.length > 0 ? (
              <Tabs value={group} onValueChange={setGroup} className="min-w-0 max-sm:w-full">
                <TabsList variant="line" aria-label="Groups" className="max-w-full overflow-x-auto">
                  {[ALL, ...groups].map((g) => (
                    <TabsTrigger key={g} value={g} className="h-11 text-[15px]">
                      {g === ALL ? 'All' : g}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            ) : null}
          </div>
          <div className="min-h-0 flex-1 overflow-auto border-t border-rule p-3 pb-24 sm:p-5 sm:pb-24 @3xl:pb-5">
            {seen.length === 0 ? (
              <p className="py-16 text-center text-ink-muted">
                {rows.length === 0
                  ? `No ${p.noun.many.toLowerCase()} yet`
                  : search === ''
                    ? 'Nothing in this group'
                    : `Nothing called “${search}”`}
              </p>
            ) : (
              <Items p={p} rows={seen} cart={cart} said={said?.id} onAdd={add} />
            )}
          </div>
        </section>
        <aside
          aria-label="Order"
          className={cn('hidden w-[22rem] shrink-0 border-rule bg-paper @3xl:block', options.side === 'left' ? 'border-r' : 'border-l')}
        >
          {order}
        </aside>
      </div>
      <div className="absolute inset-x-0 bottom-0 border-t border-rule bg-paper p-3 @3xl:hidden">
        <Button
          className="h-12 w-full justify-between px-5 text-base"
          onClick={() => {
            setOpen(true);
          }}
        >
          <span>
            {count} {count === 1 ? 'item' : 'items'}
          </span>
          <span className="ew-figures">{money(totals.total)}</span>
        </Button>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="h-[86dvh] gap-0">
          <SheetHeader className="px-5 pt-4 pb-0">
            <SheetTitle className="text-xl">Order</SheetTitle>
            <SheetDescription className="sr-only">What is being sold</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1">{order}</div>
        </SheetContent>
      </Sheet>
      {paying ? (
        <Pay
          total={totals.total}
          ways={words('pays')}
          money={money}
          onSend={(paid) => p.send({ customer, paid }, lines)}
          onClose={() => {
            setPaying(false);
          }}
          onNext={() => {
            setCart({});
            setPicked(undefined);
            setPaying(false);
          }}
        />
      ) : null}
    </div>
  );
}
