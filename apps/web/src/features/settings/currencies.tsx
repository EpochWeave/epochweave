import {
  Button,
  EmptyState,
  FormField,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  OptionSelect,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SimpleDialog,
  formatDate,
  formatNumber,
  useToast,
  Loading,
  TextSkeleton,
  RowsSkeleton,
  skeletonWidth,
  times,
} from '@ew/ui/components';
import { Pencil, Plus, RefreshCw, Search } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { todayIn } from '../../shared/format/periods';
import { SettingsPage } from '../../shared/ui/settings-rows';

interface Rate {
  readonly from: string;
  readonly to: string;
  readonly day?: string;
  readonly rate?: string;
  readonly source?: string;
  readonly note?: string;
  readonly missing?: true;
}
interface RateList {
  readonly base: string;
  readonly currencies: readonly string[];
  readonly day: string;
  readonly provider: string | null;
  readonly rates: readonly Rate[];
}

/** Currencies most businesses here meet, shown first. */
const COMMON = ['USD', 'EUR', 'GBP', 'UGX', 'TZS', 'RWF', 'ZAR', 'NGN', 'AED', 'CNY', 'INR', 'JPY'];
const nameOf = (code: string): string => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'currency' }).of(code) ?? code;
  } catch {
    return code;
  }
};
const allCurrencies = (): string[] => {
  try {
    return Intl.supportedValuesOf('currency');
  } catch {
    return COMMON;
  }
};
/** A rate rounded for reading; the exact rate is kept and used. */
const shown = (r: string | undefined): string => (r === undefined ? '' : formatNumber(r, undefined, { maximumSignificantDigits: 6 }));

/**
 * Exchange rates (ADR 0026): what each currency is worth in the base currency, fetched daily. A
 * document's own rate is changed on the document; a rate set here applies to everything on its day.
 */
export function Currencies(): ReactElement {
  const { settings, can } = useWorkspace();
  const list = useRead<RateList>('rates.list');
  const refresh = useWrite<Record<string, never>, { stored: number; failed: string[] }>('rates.refresh');
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ from?: string; rate?: string }>();
  const [history, setHistory] = useState<string>();
  const editable = can('manageMetadata');
  const base = settings.locale.baseCurrency;
  const q = query.trim().toLowerCase();
  const rows = [...(list.data?.rates ?? [])]
    .filter((r) => q === '' || r.from.toLowerCase().includes(q) || nameOf(r.from).toLowerCase().includes(q))
    .sort((a, b) => {
      const ca = COMMON.indexOf(a.from);
      const cb = COMMON.indexOf(b.from);
      return (ca < 0 ? 99 : ca) - (cb < 0 ? 99 : cb) || a.from.localeCompare(b.from);
    });
  const newest = (list.data?.rates ?? [])
    .filter((r) => r.source !== 'workspace' && r.day !== undefined)
    .map((r) => r.day ?? '')
    .sort()
    .at(-1);
  return (
    <SettingsPage>
      <div className="flex max-w-[880px] flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <InputGroup className="w-64">
            <InputGroupAddon>
              <Search aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Find a currency"
              placeholder="Find a currency"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
              }}
            />
          </InputGroup>
          <span className="flex-1 text-[13px] text-ink-muted">
            {list.isLoading ? (
              <TextSkeleton className="w-44" />
            ) : list.data?.provider ? (
              `Updated daily${newest !== undefined ? `, last on ${formatDate(newest)}` : ''}`
            ) : (
              'Daily updates are off'
            )}
          </span>
          {editable && list.data?.provider ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={refresh.isPending}
              onClick={() => {
                refresh.mutate(
                  {},
                  {
                    onSuccess: (r) => {
                      toast({
                        tone: r.failed.length > 0 ? 'refused' : 'settled',
                        message: r.failed.length > 0 ? 'Rates could not be fetched' : 'Rates updated',
                      });
                    },
                  },
                );
              }}
            >
              <RefreshCw aria-hidden />
              Update now
            </Button>
          ) : null}
          {editable ? (
            <Button
              size="sm"
              onClick={() => {
                setEditing({});
              }}
            >
              <Plus aria-hidden />
              Set a rate
            </Button>
          ) : null}
        </div>
        {list.error ? <ErrorNote error={list.error} /> : null}
        {refresh.error ? <ErrorNote error={refresh.error} /> : null}
        {rows.length === 0 && !list.isLoading ? (
          <EmptyState title={q !== '' ? 'No currency matches' : 'No rates yet'}>
            {q !== '' ? 'Try its code, such as USD.' : 'They arrive with the next daily update, or set one yourself.'}
          </EmptyState>
        ) : (
          <div className="max-h-[560px] overflow-auto rounded-xl border border-hairline bg-surface">
            <table className="w-full text-sm" aria-label="Rates">
              <thead className="sticky top-0 bg-head-band text-left text-[12.5px] text-ink-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Currency</th>
                  <th className="px-4 py-2.5 text-right font-medium">In {base}</th>
                  <th className="px-4 py-2.5 font-medium">Day</th>
                  <th className="w-14">
                    <span className="sr-only">More</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {rows.map((r) => (
                  <tr key={r.from} className="group hover:bg-ink/[0.02]">
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        aria-label={`${r.from} history`}
                        className="flex items-baseline gap-2 text-left"
                        onClick={() => {
                          setHistory(r.from);
                        }}
                      >
                        <span className="font-medium text-ink">{r.from}</span>
                        <span className="text-ink-muted">{nameOf(r.from)}</span>
                      </button>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {r.source === 'workspace' ? (
                        <span className="mr-2 rounded bg-ink/[0.06] px-1.5 py-0.5 text-[11.5px] text-ink-muted">Yours</span>
                      ) : null}
                      {r.missing ? (
                        <span className="text-ink-muted">No rate</span>
                      ) : (
                        <span title={`1 ${r.from} = ${r.rate ?? ''} ${base}`}>{shown(r.rate)}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-ink-muted">{r.day !== undefined ? formatDate(r.day) : ''}</td>
                    <td className="px-2 py-1.5 text-right">
                      {editable ? (
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Set the ${r.from} rate`}
                          className="opacity-60 group-hover:opacity-100"
                          onClick={() => {
                            setEditing({ from: r.from, ...(r.rate !== undefined ? { rate: r.rate } : {}) });
                          }}
                        >
                          <Pencil aria-hidden />
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
                {list.isLoading
                  ? times(8).map((n) => (
                      <tr key={n} aria-hidden>
                        <td className="px-4 py-2.5">
                          <TextSkeleton className={skeletonWidth(n + 2)} />
                        </td>
                        <td className="px-4 py-2.5">
                          <TextSkeleton className="ml-auto w-14" />
                        </td>
                        <td className="px-4 py-2.5">
                          <TextSkeleton className="w-20" />
                        </td>
                        <td />
                      </tr>
                    ))
                  : null}
              </tbody>
            </table>
            {list.isLoading ? (
              <span role="status" className="sr-only">
                Loading rates
              </span>
            ) : null}
          </div>
        )}
        <p className="text-[13px] text-ink-muted">For one document only, change the rate on the document itself.</p>
      </div>
      {editing !== undefined ? (
        <SetRate
          base={base}
          {...(editing.from !== undefined ? { from: editing.from } : {})}
          {...(editing.rate !== undefined ? { rate: editing.rate } : {})}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      ) : null}
      {history !== undefined ? (
        <History
          from={history}
          to={base}
          editable={editable}
          onClose={() => {
            setHistory(undefined);
          }}
        />
      ) : null}
    </SettingsPage>
  );
}

/** Set a rate for a day: it applies to everything converted on and after that day. */
function SetRate({ base, from, rate, onClose }: { base: string; from?: string; rate?: string; onClose: () => void }): ReactElement {
  const { settings } = useWorkspace();
  const set = useWrite<{ from: string; to: string; day: string; rate: string }>('rates.set');
  const toast = useToast();
  const [cur, setCur] = useState(from ?? 'USD');
  const [day, setDay] = useState(todayIn(settings.timeZone));
  const [value, setValue] = useState(rate ?? '');
  const valid = /^\d{1,18}(\.\d{1,12})?$/.test(value) && Number(value) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(day) && cur !== base;
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={from !== undefined ? `Set the ${from} rate` : 'Set a rate'}
      description="Used from this day until a newer rate."
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!valid || set.isPending}
            onClick={() => {
              set.mutate(
                { from: cur, to: base, day, rate: value },
                {
                  onSuccess: () => {
                    toast({ tone: 'settled', message: 'Rate saved' });
                    onClose();
                  },
                },
              );
            }}
          >
            Save rate
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {from === undefined ? (
          <FormField label="Currency" className="sm:col-span-2">
            {(p) => (
              <OptionSelect
                {...p}
                value={cur}
                onValueChange={setCur}
                options={allCurrencies()
                  .filter((c) => c !== base)
                  .map((c) => ({ value: c, label: `${c} · ${nameOf(c)}` }))}
              />
            )}
          </FormField>
        ) : null}
        <FormField label={`1 ${cur} in ${base}`}>
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={value}
              onChange={(e) => {
                setValue(e.target.value.trim());
              }}
            />
          )}
        </FormField>
        <FormField label="From">
          {(p) => (
            <Input
              {...p}
              type="date"
              value={day}
              onChange={(e) => {
                setDay(e.target.value);
              }}
            />
          )}
        </FormField>
      </div>
      {set.error ? <ErrorNote error={set.error} /> : null}
    </SimpleDialog>
  );
}

/** One currency's rates, newest first; a rate you set can be removed. */
function History({ from, to, editable, onClose }: { from: string; to: string; editable: boolean; onClose: () => void }): ReactElement {
  const rows = useRead<Rate[]>('rates.history', { from, to });
  const remove = useWrite<{ from: string; to: string; day: string }>('rates.remove');
  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <SheetContent className="w-full gap-0 sm:max-w-md">
        <SheetHeader className="border-b border-hairline">
          <SheetTitle>
            {from} · {nameOf(from)}
          </SheetTitle>
          <SheetDescription>
            1 {from} in {to}, newest first
          </SheetDescription>
        </SheetHeader>
        <div className="overflow-y-auto px-4 py-2">
          {rows.isLoading ? (
            <Loading label="Loading the rates" className="divide-y divide-hairline text-sm">
              <RowsSkeleton rows={8} lines={1} className="py-2" />
            </Loading>
          ) : (
            <ul aria-label="Rate history" className="divide-y divide-hairline text-sm">
              {(rows.data ?? []).map((r) => (
                <li key={`${r.day ?? ''}-${r.source ?? ''}-${r.rate ?? ''}`} className="flex items-center gap-3 py-2">
                  <span className="w-28 text-ink-muted">{r.day !== undefined ? formatDate(r.day) : ''}</span>
                  <span className="flex-1 tabular-nums">{shown(r.rate)}</span>
                  {r.source === 'workspace' ? (
                    <>
                      <span className="rounded bg-ink/[0.06] px-1.5 py-0.5 text-[11.5px] text-ink-muted">Yours</span>
                      {editable && r.day !== undefined ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            remove.mutate({ from, to, day: r.day ?? '' });
                          }}
                        >
                          Remove
                        </Button>
                      ) : null}
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {remove.error ? <ErrorNote error={remove.error} /> : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
