import {
  BoxSkeleton,
  Button,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Loading,
  Mark,
  TextSkeleton,
  cn,
  skeletonWidth,
  times,
  useToast,
} from '@ew/ui/components';
import { startingValue, type ScreenElement } from '@ew/shared/contracts';
import { Minus, Plus, Search, ShoppingBasket } from 'lucide-react';
import { useEffect, useId, useState, type ReactElement } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { describeError } from '../../shared/api/client';
import { useSession } from '../../shared/workspace/session';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { initials } from '../../shared/metadata/layout';
import { asText, displayValue, fromDraft, toDraft, type Draft, type RecordJson } from '../../shared/format/values';
import { todayIn } from '../../shared/format/periods';
import type { FieldInfo } from '../../shared/metadata/metadata';
import { recordTitle } from '../../shared/metadata/record-title';
import { FieldInput } from '../records';
import { Moves, useItemTitles } from './parts';
import { Queue } from './queue';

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
    <div className="flex min-h-0 flex-1 flex-col bg-ground text-[15px]">
      <header className="flex h-14 shrink-0 items-center gap-4 bg-night px-5 text-night-ink">
        <Logo />
        <h1 className="truncate font-semibold text-white">{s.props.name}</h1>
        {s.definedBy.startsWith('module:') ? (
          <span className="hidden truncate text-night-muted sm:inline">Screen from the {s.definedBy.slice('module:'.length)} module</span>
        ) : null}
        <span className="flex-1" />
        <Person />
        <Link to={`/w/${ws}`} className="shrink-0 font-semibold text-night-accent hover:underline">
          Back to the app
        </Link>
      </header>
      <div className="flex min-h-0 flex-1 flex-wrap gap-4 overflow-y-auto p-4 pb-24 lg:pb-4">
        {blocks.map((b) =>
          b.kind === 'tiles' ? (
            <Tiles key={b.id} element={b} basket={basket} basketId={basketId} onBasket={setBasketId} />
          ) : b.kind === 'basket' ? (
            <Basket key={b.id} element={b} basketId={basketId} onBasket={setBasketId} />
          ) : (
            <Queue key={b.id} element={b} />
          ),
        )}
      </div>
    </div>
  );
}

/** The workspace's own logo, as in the sidebar. */
function Logo(): ReactElement {
  const logo = useRead<{ logo: string | null }>('workspace.logo');
  const picture = logo.data?.logo;
  if (logo.isLoading) return <BoxSkeleton className="size-[26px] rounded-[6px] bg-ink-faint/30" />;
  return picture != null ? (
    <img src={picture} alt="" className="size-[26px] rounded-[6px] object-contain" />
  ) : (
    <Mark className="size-[26px]" label="" />
  );
}

/** Who is at the till: initials and first name. */
function Person(): ReactElement | null {
  const { api } = useSession();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.me() });
  const name = me.data?.user.displayName;
  if (name === undefined) return null;
  return (
    <span className="hidden items-center gap-2 sm:inline-flex">
      <span aria-hidden className="grid size-7 place-items-center rounded-full bg-night-raised text-[11px] font-semibold text-night-ink">
        {initials(name)}
      </span>
      {name.split(/\s+/)[0]}
    </span>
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
        <InputGroup className="h-11 min-w-60 flex-1 rounded-xl bg-paper">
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
                className={cn('h-11 rounded-xl px-4 text-[15px] font-medium', group !== o.id && 'bg-paper')}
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
      {list.isLoading ? (
        <Loading className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {times(9).map((n) => (
            <div key={n} className="flex min-h-24 flex-col justify-between gap-[22px] rounded-xl border border-rule bg-paper p-3.5">
              <TextSkeleton className={skeletonWidth(n)} />
              {sub ? <TextSkeleton className="w-16" /> : null}
            </div>
          ))}
        </Loading>
      ) : null}
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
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
              className="flex h-full min-h-24 w-full flex-col justify-between gap-[22px] rounded-xl border border-rule bg-paper p-3.5 text-left transition-colors hover:border-ink/30 active:scale-[0.99] disabled:opacity-60"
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

/** What a new basket starts with, as a form for the same record would. */
function useStart(object: string | undefined): () => Record<string, unknown> {
  const { meta, settings } = useWorkspace();
  return () => {
    const today = todayIn(settings.timeZone);
    return Object.fromEntries(
      (object !== undefined ? meta.fields(object) : []).flatMap((f) => {
        const v = startingValue(f.props, today);
        return v === undefined ? [] : [[f.props.key, v]];
      }),
    );
  };
}

/** A quantity as its field takes it: a whole number, or an exact decimal written as text. */
function useCounted(lines: ScreenElement['lines']): (n: number) => number | string {
  const { meta } = useWorkspace();
  const exact = lines?.quantity !== undefined && meta.field(lines.object, lines.quantity)?.props.type === 'decimal';
  return (n) => (exact ? String(n) : n);
}

/** Add a record to the basket's lines: one more of it, starting the basket when there is none. */
function useAdd(basket: ScreenElement | undefined, basketId: string | undefined, onBasket: (id: string) => void) {
  const create = useWrite<{ object: string; values: Record<string, unknown> }, RecordJson>('records.create');
  const update = useWrite<{ object: string; id: string; version: number; values: Record<string, unknown> }, RecordJson>('records.update');
  const start = useStart(basket?.object);
  const lines = basket?.lines;
  const counted = useCounted(lines);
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
        id = (await create.mutateAsync({ object: basket.object, values: start() })).id;
        onBasket(id);
      }
      const existing = basketId !== undefined ? current.data?.records.find((l) => l.values[lines.item] === item.id) : undefined;
      if (existing && lines.quantity !== undefined) {
        const q = Number(asText(existing.values[lines.quantity]) || '0');
        await update.mutateAsync({
          object: lines.object,
          id: existing.id,
          version: existing.version,
          values: { [lines.quantity]: counted(q + 1) },
        });
      } else {
        await create.mutateAsync({
          object: lines.object,
          values: { [lines.via]: id, [lines.item]: item.id, ...(lines.quantity !== undefined ? { [lines.quantity]: counted(1) } : {}) },
        });
      }
      return undefined;
    } catch (e) {
      return describeError(e);
    }
  };
  return { add, busy: create.isPending || update.isPending };
}

/** Whether an element is on the screen, so that nothing need lead to it. */
function useInSight(id: string): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = document.getElementById(id);
    if (!el || typeof IntersectionObserver !== 'function') return;
    const o = new IntersectionObserver(([e]) => {
      setSeen(e?.isIntersecting === true);
    });
    o.observe(el);
    return () => {
      o.disconnect();
    };
  }, [id]);
  return seen;
}

/** Fields of the record to fill in, such as the table: each is saved as it is chosen, and starts the basket when there is none. */
function Details({
  element,
  record,
  onBasket,
}: {
  element: ScreenElement;
  record: RecordJson | undefined;
  onBasket: (id: string) => void;
}): ReactElement | null {
  const { meta } = useWorkspace();
  const toast = useToast();
  const start = useStart(element.object);
  const create = useWrite<{ object: string; values: Record<string, unknown> }, RecordJson>('records.create');
  const update = useWrite<{ object: string; id: string; version: number; values: Record<string, unknown> }, RecordJson>('records.update');
  const fields = (element.fields ?? []).flatMap((k) => meta.field(element.object, k) ?? []);
  if (fields.length === 0) return null;
  const before = record?.values ?? start();
  const save = (field: FieldInfo, draft: Draft): void => {
    const parsed = fromDraft(field.props, draft);
    if (!parsed.ok) {
      toast({ tone: 'refused', message: parsed.error });
      return;
    }
    const values = { [field.props.key]: parsed.value };
    const onError = (e: unknown): void => {
      toast({ tone: 'refused', message: describeError(e) });
    };
    if (record) update.mutate({ object: record.object, id: record.id, version: record.version, values }, { onError });
    else
      create.mutate(
        { object: element.object, values: { ...before, ...values } },
        {
          onError,
          onSuccess: (r) => {
            onBasket(r.id);
          },
        },
      );
  };
  return (
    <div className="flex flex-col gap-3 pb-3">
      {fields.map((f) => (
        <Detail
          key={`${f.props.key}:${JSON.stringify(before[f.props.key] ?? null)}`}
          field={f}
          value={before[f.props.key]}
          busy={create.isPending || update.isPending}
          onSave={(d) => {
            save(f, d);
          }}
        />
      ))}
    </div>
  );
}

/** One of them: a choice is saved at once, and text when it is left. */
function Detail({
  field,
  value,
  busy,
  onSave,
}: {
  field: FieldInfo;
  value: unknown;
  busy: boolean;
  onSave: (d: Draft) => void;
}): ReactElement {
  const id = useId();
  const saved = toDraft(field.props, value);
  const [draft, setDraft] = useState<Draft>(saved);
  const chosen = ['select', 'relation', 'boolean', 'date'].includes(field.props.type);
  return (
    <div
      className="flex flex-col gap-1.5"
      onBlur={() => {
        if (!chosen && JSON.stringify(draft) !== JSON.stringify(saved)) onSave(draft);
      }}
    >
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {field.props.label}
      </label>
      <FieldInput
        field={field}
        value={draft}
        control={{ id }}
        chips
        disabled={busy && chosen}
        onChange={(d) => {
          setDraft(d);
          if (chosen) onSave(d);
        }}
      />
    </div>
  );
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
  const counted = useCounted(lines);
  const record = useRead<RecordJson>('records.get', { object: element.object, id: basketId ?? '' }, { enabled: basketId !== undefined });
  const list = useRead<Page>(
    'records.list',
    { object: lines?.object ?? '', filter: [{ field: lines?.via ?? '', op: 'eq', value: basketId ?? '' }], limit: 500 },
    { enabled: lines !== undefined && basketId !== undefined },
  );
  const update = useWrite<{ object: string; id: string; version: number; values: Record<string, unknown> }, RecordJson>('records.update');
  const remove = useWrite<{ object: string; id: string; version: number }>('records.delete', { gone: (i) => i.id });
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
  const movesId = useId();
  const inSight = useInSight(movesId);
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
  const amountField = lines
    ? meta.fields(lines.object).find((f) => (lines.amount !== undefined ? f.props.key === lines.amount : f.props.type === 'money'))
    : undefined;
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
    else update.mutate({ object: lines.object, id: r.id, version: r.version, values: { [lines.quantity]: counted(q) } }, done);
  };
  return (
    <aside
      id={saleId}
      aria-label={element.label ?? o?.props.labelSingular}
      className="flex min-h-[28rem] scroll-mt-3 flex-[1_1_380px] flex-col gap-1.5 self-stretch rounded-2xl bg-paper p-5 lg:max-w-[440px]"
    >
      <div className="flex items-center gap-2 pb-2">
        <h2 className="flex-1 text-[20px] font-semibold text-ink">{element.label ?? o?.props.labelSingular}</h2>
        {record.data !== undefined && titleOf(record.data) !== '' ? (
          <span className="text-sm text-ink-muted">{titleOf(record.data)}</span>
        ) : null}
      </div>
      <Details element={element} record={open ? record.data : undefined} onBasket={onBasket} />
      {basketId !== undefined && list.isLoading ? (
        <Loading label="Opening what was started" className="flex flex-1 flex-col">
          {times(3).map((n) => (
            <div key={n} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 border-b border-hairline py-3">
              <TextSkeleton className={skeletonWidth(n)} />
              <BoxSkeleton className="h-7 w-20 rounded-lg" />
              <TextSkeleton className="w-[60px]" />
            </div>
          ))}
        </Loading>
      ) : rows.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-ink-muted">
          <ShoppingBasket aria-hidden className="size-8 text-ink-faint" />
          <p>Choose items to start.</p>
        </div>
      ) : (
        <ul className="flex flex-1 flex-col overflow-y-auto">
          {rows.map((r) => {
            const name = titles(asText(r.values[lines?.item ?? ''])) ?? '…';
            return (
              <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 border-b border-hairline py-3">
                <span className="min-w-0 truncate text-ink">{name}</span>
                {lines?.quantity !== undefined ? (
                  <span className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="icon-sm"
                      className="size-7 rounded-lg"
                      aria-label={`One less ${name}`}
                      onClick={() => {
                        step(r, -1);
                      }}
                    >
                      <Minus aria-hidden />
                    </Button>
                    <span className="ew-figures w-5 text-center">{asText(r.values[lines.quantity])}</span>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      className="size-7 rounded-lg"
                      aria-label={`One more ${name}`}
                      onClick={() => {
                        step(r, 1);
                      }}
                    >
                      <Plus aria-hidden />
                    </Button>
                  </span>
                ) : (
                  <span />
                )}
                <span className="ew-figures min-w-[60px] text-right text-ink">
                  {amountField ? displayValue(amountField.props, r.values[amountField.props.key], { timeZone: settings.timeZone }) : ''}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex justify-between pt-3 text-ink-muted">
        <span>Items</span>
        <span className="ew-figures">{items}</span>
      </div>
      {totalField ? (
        <p className="mb-3 mt-1.5 flex items-baseline justify-between text-[28px] font-semibold tracking-tight text-ink">
          <span>Total</span>
          <span className="ew-figures">{totalText}</span>
        </p>
      ) : null}
      <div id={movesId}>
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
                    // On a phone, back up to the tiles for the next one.
                    document.getElementById(saleId)?.parentElement?.scrollTo({ top: 0, behavior: 'smooth' });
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
              <Button key={e} disabled className="h-[60px] rounded-xl px-3 text-[17px] leading-tight font-semibold whitespace-normal">
                {flow?.props.states[flow.props.initial]?.on?.[e]?.label ?? e}
              </Button>
            ))}
          </div>
        )}
      </div>
      {basketId !== undefined ? (
        <Button
          variant="outline"
          className="mt-1 h-11 rounded-xl text-[15px] font-normal"
          onClick={() => {
            onBasket(undefined);
            toast({ tone: 'neutral', message: 'Held: it stays open in the list' });
          }}
        >
          Put on hold
        </Button>
      ) : null}
      {rows.length > 0 && !inSight ? (
        // On a phone the sale sits below the tiles: this bar keeps the total in sight and jumps to it.
        <div className="fixed inset-x-3 bottom-3 z-20 flex items-center gap-3 rounded-2xl bg-night px-4 py-3 text-night-ink shadow-overlay lg:hidden">
          <span className="min-w-0 flex-1">
            <span className="block text-xs text-night-muted">
              {items} {items === 1 ? 'item' : 'items'}
            </span>
            <span className="ew-figures block text-lg font-semibold text-white">{totalText}</span>
          </span>
          <Button
            className="h-11 rounded-xl px-5 font-semibold"
            onClick={() => {
              document.getElementById(saleId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          >
            Review
          </Button>
        </div>
      ) : null}
    </aside>
  );
}
