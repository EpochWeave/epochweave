import { Button, InputGroup, InputGroupAddon, InputGroupInput, cn, useToast } from '@ew/ui/components';
import type { ScreenElement } from '@ew/shared/contracts';
import { Minus, Plus, Search, ShoppingBasket } from 'lucide-react';
import { useEffect, useId, useState, type ReactElement } from 'react';
import { useParams } from 'react-router';
import { describeError } from '../api/client';
import { IconByName } from '../app/icons';
import { ErrorNote } from '../app/ui';
import { useRead, useWorkspace, useWrite } from '../app/workspace';
import { asText, displayValue, type RecordJson } from '../domain/values';
import { recordTitle } from './records';
import { useTransitions } from './record/stage';

interface Page {
  readonly records: RecordJson[];
}

/** The basket a screen is putting together, remembered per workspace, screen and browser. */
function useBasketId(ws: string, screen: string): [string | undefined, (id: string | undefined) => void] {
  const k = `ew.basket.${ws}.${screen}`;
  const [id, setId] = useState<string | undefined>(() => {
    try {
      return window.localStorage.getItem(k) ?? undefined;
    } catch {
      return undefined;
    }
  });
  const set = (v: string | undefined): void => {
    setId(v);
    try {
      if (v === undefined) window.localStorage.removeItem(k);
      else window.localStorage.setItem(k, v);
    } catch {
      // Without storage the basket lasts as long as the page.
    }
  };
  return [id, set];
}

/**
 * A screen: a full page made of screen blocks for work that is not a record page, such as a till.
 * Everything it does is ordinary record work: a sale is a record, its lines are records, paying is
 * a stage move, and totals come from the calculation models (ADR 0018, ADR 0019).
 */
export function ScreenPage(): ReactElement {
  const { screen = '' } = useParams();
  const { id: ws, meta } = useWorkspace();
  const s = meta.screen(`screen:${screen}`);
  const [basketId, setBasketId] = useBasketId(ws, screen);
  if (!s)
    return (
      <div className="p-6">
        <ErrorNote error={new Error(`This workspace has no screen "${screen}".`)} />
      </div>
    );
  const blocks = [...s.props.elements].filter((e) => e.hidden !== true).sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const basket = blocks.find((b) => b.kind === 'basket');
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-ground">
      <header className="flex items-center gap-3 border-b border-rule bg-paper px-6 py-3">
        <span aria-hidden className="grid size-9 place-items-center rounded-xl bg-night text-brand">
          <IconByName name={s.props.icon} className="size-5" />
        </span>
        <h1 className="text-xl font-semibold tracking-tight text-ink">{s.props.name}</h1>
      </header>
      <div className="flex min-h-0 flex-1 flex-wrap gap-4 overflow-y-auto p-4 pb-24 lg:pb-4">
        {blocks.map((b) =>
          b.kind === 'tiles' ? (
            <Tiles key={b.id} element={b} basket={basket} basketId={basketId} onBasket={setBasketId} />
          ) : (
            <Basket key={b.id} element={b} basketId={basketId} onBasket={setBasketId} />
          ),
        )}
      </div>
    </div>
  );
}

/** Records as big buttons, with a search and a chip per group. Choosing one adds it to the basket. */
function Tiles({
  element,
  basket,
  basketId,
  onBasket,
}: {
  element: ScreenElement;
  basket: ScreenElement | undefined;
  basketId: string | undefined;
  onBasket: (id: string) => void;
}): ReactElement {
  const { meta, settings } = useWorkspace();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState<string>();
  const groupField = element.groupBy !== undefined ? meta.field(element.object, element.groupBy) : undefined;
  const sub = element.subtitle !== undefined ? meta.field(element.object, element.subtitle) : undefined;
  const list = useRead<Page>('records.list', {
    object: element.object,
    ...(search.trim() !== '' ? { search: search.trim() } : {}),
    ...(group !== undefined && groupField ? { filter: [{ field: groupField.props.key, op: 'eq', value: group }] } : {}),
    limit: 200,
  });
  const add = useAdd(basket, basketId, onBasket);
  return (
    <section
      aria-label={element.label ?? meta.object(element.object)?.props.labelPlural}
      className="flex min-w-0 flex-[999_1_32rem] flex-col gap-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-11 min-w-56 flex-1 bg-paper">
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
        {groupField ? (
          <div role="group" aria-label={groupField.props.label} className="flex flex-wrap gap-1.5">
            {[{ id: undefined, label: 'All' }, ...(groupField.props.options ?? [])].map((o) => (
              <Button
                key={o.id ?? 'all'}
                size="lg"
                variant={group === o.id ? 'default' : 'outline'}
                aria-pressed={group === o.id}
                className={cn('h-11 rounded-xl px-4', group !== o.id && 'bg-paper')}
                onClick={() => {
                  setGroup(o.id);
                }}
              >
                {o.label}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      {list.error ? <ErrorNote error={list.error} /> : null}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
        {(list.data?.records ?? []).map((r) => (
          <li key={r.id}>
            <button
              type="button"
              disabled={basket === undefined || add.busy}
              onClick={() => {
                void add.add(r).then((problem) => {
                  if (problem !== undefined) toast({ tone: 'refused', message: problem });
                });
              }}
              className="flex h-full min-h-28 w-full flex-col justify-between gap-4 rounded-xl border border-rule bg-paper p-4 text-left transition-colors hover:border-ink/30 hover:shadow-sheet active:scale-[0.99] disabled:opacity-60"
            >
              <span className="font-semibold text-ink">{recordTitle(meta, r)}</span>
              {sub ? (
                <span className="ew-figures text-ink-muted">
                  {displayValue(sub.props, r.values[sub.props.key], { timeZone: settings.timeZone })}
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Add a record to the basket's lines: one more of it, starting the basket when there is none. */
function useAdd(basket: ScreenElement | undefined, basketId: string | undefined, onBasket: (id: string) => void) {
  const create = useWrite<{ object: string; values: Record<string, unknown> }, RecordJson>('records.create');
  const update = useWrite<{ object: string; id: string; version: number; values: Record<string, unknown> }, RecordJson>('records.update');
  const lines = basket?.lines;
  const current = useRead<Page>(
    'records.list',
    { object: lines?.object ?? '', filter: [{ field: lines?.via ?? '', op: 'eq', value: basketId ?? '' }], limit: 500 },
    { enabled: lines !== undefined && basketId !== undefined },
  );
  const add = async (item: RecordJson): Promise<string | undefined> => {
    if (!basket || !lines) return 'This screen has no basket';
    try {
      let id = basketId;
      if (id === undefined) {
        id = (await create.mutateAsync({ object: basket.object, values: {} })).id;
        onBasket(id);
      }
      const existing = basketId !== undefined ? current.data?.records.find((l) => l.values[lines.item] === item.id) : undefined;
      if (existing && lines.quantity !== undefined) {
        const q = Number(asText(existing.values[lines.quantity]) || '0');
        await update.mutateAsync({ object: lines.object, id: existing.id, version: existing.version, values: { [lines.quantity]: q + 1 } });
      } else {
        await create.mutateAsync({
          object: lines.object,
          values: { [lines.via]: id, [lines.item]: item.id, ...(lines.quantity !== undefined ? { [lines.quantity]: 1 } : {}) },
        });
      }
      return undefined;
    } catch (e) {
      return describeError(e);
    }
  };
  return { add, busy: create.isPending || update.isPending };
}

/** The record being put together: its lines, its total, and its stage moves as big buttons. */
function Basket({
  element,
  basketId,
  onBasket,
}: {
  element: ScreenElement;
  basketId: string | undefined;
  onBasket: (id: string | undefined) => void;
}): ReactElement {
  const { meta, settings } = useWorkspace();
  const toast = useToast();
  const lines = element.lines;
  const record = useRead<RecordJson>('records.get', { object: element.object, id: basketId ?? '' }, { enabled: basketId !== undefined });
  const list = useRead<Page>(
    'records.list',
    { object: lines?.object ?? '', filter: [{ field: lines?.via ?? '', op: 'eq', value: basketId ?? '' }], limit: 500 },
    { enabled: lines !== undefined && basketId !== undefined },
  );
  const update = useWrite<{ object: string; id: string; version: number; values: Record<string, unknown> }, RecordJson>('records.update');
  const remove = useWrite<{ object: string; id: string; version: number }>('records.delete');
  const move = useWrite<{ object: string; id: string; version: number; event: string; field: string }, RecordJson>('records.transition');
  const o = meta.object(element.object);
  // The basket's own name, if it has one (a new sale usually has none).
  const titleField = meta.titleField(element.object);
  const titleOf = (r: RecordJson): string => (titleField ? asText(r.values[titleField.props.key]) : '');
  const flow = meta.flows(element.object)[0];
  // A basket that moved on (paid elsewhere) or was deleted starts over.
  const open = record.data !== undefined && flow !== undefined && record.data.values[flow.props.field] === flow.props.initial;
  useEffect(() => {
    if (basketId !== undefined && (record.error !== null || (record.data !== undefined && !open))) onBasket(undefined);
  }, [basketId, record.error, record.data, open, onBasket]);
  const rows = basketId !== undefined ? [...(list.data?.records ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : [];
  const totalField = element.total !== undefined ? meta.field(element.object, element.total) : undefined;
  const saleId = useId();
  // An empty basket still shows its currency: "KES 0.00", not "0".
  const totalText = (() => {
    if (!totalField) return '';
    const v = record.data?.values[totalField.props.key];
    const empty =
      totalField.props.type === 'money' && totalField.props.currency !== undefined
        ? { amount: '0', currency: totalField.props.currency }
        : '0';
    return displayValue(totalField.props, v ?? empty, { timeZone: settings.timeZone }) || '0';
  })();
  const itemField = lines ? meta.field(lines.object, lines.item) : undefined;
  const amountField = lines ? meta.fields(lines.object).find((f) => f.props.type === 'money') : undefined;
  const titles = useItemTitles(itemField?.props.target);
  const items = rows.reduce((n, r) => n + (lines?.quantity !== undefined ? Number(asText(r.values[lines.quantity]) || '0') : 1), 0);
  const step = (r: RecordJson, by: number): void => {
    if (!lines?.quantity) return;
    const q = Number(asText(r.values[lines.quantity]) || '0') + by;
    const done = {
      onError: (e: unknown) => {
        toast({ tone: 'refused', message: describeError(e) });
      },
    };
    if (q <= 0) remove.mutate({ object: lines.object, id: r.id, version: r.version }, done);
    else update.mutate({ object: lines.object, id: r.id, version: r.version, values: { [lines.quantity]: q } }, done);
  };
  return (
    <aside
      id={saleId}
      aria-label={element.label ?? o?.props.labelSingular}
      className="flex min-h-[28rem] scroll-mt-3 flex-[1_1_22rem] flex-col gap-1 self-stretch rounded-2xl bg-paper p-5 shadow-sheet lg:max-w-md"
    >
      <div className="flex items-center gap-2 pb-2">
        <h2 className="flex-1 text-lg font-semibold text-ink">{element.label ?? o?.props.labelSingular}</h2>
        {record.data !== undefined && titleOf(record.data) !== '' ? (
          <span className="text-sm text-ink-muted">{titleOf(record.data)}</span>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-ink-muted">
          <ShoppingBasket aria-hidden className="size-8 text-ink-faint" />
          <p>Choose items on the left to start.</p>
        </div>
      ) : (
        <ul className="flex flex-1 flex-col overflow-y-auto">
          {rows.map((r) => {
            const name = titles(asText(r.values[lines?.item ?? ''])) ?? '…';
            return (
              <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 border-b border-rule py-3">
                <span className="min-w-0 text-ink">{name}</span>
                <span className="ew-figures text-right font-medium text-ink">
                  {amountField ? displayValue(amountField.props, r.values[amountField.props.key], { timeZone: settings.timeZone }) : ''}
                </span>
                {lines?.quantity !== undefined ? (
                  <span className="col-span-2 flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={`One less ${name}`}
                      onClick={() => {
                        step(r, -1);
                      }}
                    >
                      <Minus aria-hidden />
                    </Button>
                    <span className="ew-figures w-6 text-center">{asText(r.values[lines.quantity])}</span>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={`One more ${name}`}
                      onClick={() => {
                        step(r, 1);
                      }}
                    >
                      <Plus aria-hidden />
                    </Button>
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex justify-between pt-3 text-sm text-ink-muted">
        <span>Items</span>
        <span className="ew-figures">{items}</span>
      </div>
      {totalField ? (
        <p className="flex items-baseline justify-between pb-3 text-3xl font-semibold tracking-tight text-ink">
          <span>Total</span>
          <span className="ew-figures">{totalText}</span>
        </p>
      ) : null}
      {record.data !== undefined && open ? (
        <Moves
          record={record.data}
          events={element.events ?? []}
          busy={move.isPending || rows.length === 0}
          onMove={(m) => {
            const r = record.data;
            if (!r) return;
            move.mutate(
              { object: r.object, id: r.id, version: r.version, event: m.event, field: m.field },
              {
                onSuccess: () => {
                  toast({ tone: 'settled', message: `${o?.props.labelSingular ?? 'Done'}: ${m.label ?? m.event}` });
                  onBasket(undefined);
                },
                onError: (e) => {
                  toast({ tone: 'refused', message: describeError(e) });
                },
              },
            );
          }}
        />
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          {(element.events ?? []).map((e) => (
            <Button key={e} disabled className="h-16 rounded-xl text-base">
              {flow?.props.states[flow.props.initial]?.on?.[e]?.label ?? e}
            </Button>
          ))}
        </div>
      )}
      {basketId !== undefined ? (
        <Button
          variant="outline"
          className="mt-2 h-11 rounded-xl"
          onClick={() => {
            onBasket(undefined);
            toast({ tone: 'neutral', message: 'Held: it stays open in the list' });
          }}
        >
          Hold and start another
        </Button>
      ) : null}
      {rows.length > 0 ? (
        // On a phone the sale sits below the tiles: this bar keeps the total in sight and jumps to it.
        <div className="fixed inset-x-3 bottom-3 z-20 flex items-center gap-3 rounded-2xl bg-night px-4 py-3 text-night-ink shadow-overlay lg:hidden">
          <span className="min-w-0 flex-1">
            <span className="block text-xs text-night-muted">
              {items} {items === 1 ? 'item' : 'items'}
            </span>
            <span className="ew-figures block text-lg font-semibold text-white">{totalText}</span>
          </span>
          <Button
            className="h-11 rounded-xl bg-brand px-5 font-semibold text-brand-ink hover:bg-brand/90"
            onClick={() => {
              document.getElementById(saleId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          >
            Review and pay
          </Button>
        </div>
      ) : null}
    </aside>
  );
}

function Moves({
  record,
  events,
  busy,
  onMove,
}: {
  record: RecordJson;
  events: readonly string[];
  busy: boolean;
  onMove: (m: { event: string; field: string; label?: string }) => void;
}): ReactElement {
  const moves = useTransitions(record).filter((m) => events.length === 0 || events.includes(m.event));
  return (
    <div className="grid grid-cols-2 gap-2.5">
      {moves.map((m, i) => (
        <Button
          key={m.event}
          disabled={busy || !m.allowed}
          title={m.allowed ? undefined : m.reasons.join('; ')}
          className={cn('h-16 rounded-xl text-base font-semibold', i === 0 && 'bg-brand text-brand-ink hover:bg-brand/90')}
          onClick={() => {
            onMove(m);
          }}
        >
          {m.label ?? m.event}
        </Button>
      ))}
    </div>
  );
}

/** Names of the picked records (products), for the basket's lines. */
function useItemTitles(target: string | undefined): (id: string) => string | undefined {
  const { meta } = useWorkspace();
  const list = useRead<Page>('records.list', { object: target ?? '', limit: 500 }, { enabled: target !== undefined });
  const t = target !== undefined ? meta.titleField(target) : undefined;
  const map = new Map((list.data?.records ?? []).map((r) => [r.id, t ? asText(r.values[t.props.key]) : r.id]));
  return (id) => map.get(id);
}
