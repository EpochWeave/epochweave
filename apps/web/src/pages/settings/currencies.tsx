import { Button, FormField, Input, OptionSelect, SimpleDialog, StatusBadge, useToast } from '@ew/ui/components';
import { formatDate, formatNumber } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { ErrorNote, Loading, Section } from '../../app/ui';
import { useRead, useWorkspace, useWrite } from '../../app/workspace';
import { todayIn } from '../../domain/periods';
import { SettingsPage } from './rows';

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

const sourceLabel = (s: string | undefined): string => (s === 'workspace' ? 'Typed here' : s === 'frankfurter' ? 'Frankfurter' : (s ?? ''));

/**
 * Exchange rates (ADR 0026): the rate of each currency in use to the base currency, where it came
 * from, its history, and rates typed for a day.
 */
export function Currencies(): ReactElement {
  const { settings, can } = useWorkspace();
  const list = useRead<RateList>('rates.list');
  const refresh = useWrite<Record<string, never>, { stored: number; failed: string[] }>('rates.refresh');
  const toast = useToast();
  const [history, setHistory] = useState<string>();
  const editable = can('manageMetadata');
  const base = settings.locale.baseCurrency;
  return (
    <SettingsPage
      crumb="Settings › Workspace"
      title="Exchange rates"
      lede={`What other currencies are worth in ${base}, where each rate came from, and rates you type yourself.`}
    >
      <Section
        title="Rates today"
        actions={
          editable && list.data?.provider ? (
            <Button
              size="sm"
              variant="outline"
              disabled={refresh.isPending}
              onClick={() => {
                refresh.mutate(
                  {},
                  {
                    onSuccess: (r) => {
                      toast({
                        tone: r.failed.length > 0 ? 'refused' : 'settled',
                        message: r.failed.length > 0 ? `Could not fetch ${r.failed.join(', ')}` : 'Rates fetched',
                      });
                    },
                  },
                );
              }}
            >
              Fetch rates now
            </Button>
          ) : null
        }
      >
        <p className="max-w-prose text-ink-muted">
          Everything is kept and reported in {base}. Amounts in other currencies convert at the newest rate on or before their date
          {list.data?.provider ? ', fetched daily from central-bank reference rates (Frankfurter)' : ''}. A rate typed here wins over the
          fetched rate of the same day.
        </p>
        {list.error ? <ErrorNote error={list.error} /> : null}
        {refresh.error ? <ErrorNote error={refresh.error} /> : null}
        {list.isLoading ? (
          <Loading />
        ) : !list.data || list.data.currencies.length === 0 ? (
          <p className="text-sm text-ink-muted">Only {base} is in use. Add other currencies under Workspace › Regional.</p>
        ) : (
          <table className="w-full max-w-2xl text-sm" aria-label="Rates">
            <thead className="text-left text-ink-muted">
              <tr className="border-b border-rule">
                <th className="py-2 font-normal">Currency</th>
                <th className="py-2 font-normal">Rate</th>
                <th className="py-2 font-normal">Day</th>
                <th className="py-2 font-normal">Source</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.data.rates.map((r) => (
                <tr key={r.from} className="border-b border-rule">
                  <td className="py-2 font-medium">{r.from}</td>
                  <td className="py-2 tabular-nums">
                    {r.missing ? (
                      <StatusBadge tone="attention">No rate yet</StatusBadge>
                    ) : (
                      `1 ${r.from} = ${formatNumber(r.rate ?? '')} ${r.to}`
                    )}
                  </td>
                  <td className="py-2 text-ink-muted">{r.day ? formatDate(r.day) : ''}</td>
                  <td className="py-2 text-ink-muted">{sourceLabel(r.source)}</td>
                  <td className="py-2 text-right">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        setHistory(r.from);
                      }}
                    >
                      History
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      {editable && list.data && list.data.currencies.length > 0 ? <AddRate base={base} currencies={list.data.currencies} /> : null}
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

function AddRate({ base, currencies }: { base: string; currencies: readonly string[] }): ReactElement {
  const { settings } = useWorkspace();
  const set = useWrite<{ from: string; to: string; day: string; rate: string; note?: string }>('rates.set');
  const toast = useToast();
  const [from, setFrom] = useState(currencies[0] ?? '');
  const [day, setDay] = useState(todayIn(settings.timeZone));
  const [rate, setRate] = useState('');
  const [note, setNote] = useState('');
  const valid = /^\d{1,18}(\.\d{1,12})?$/.test(rate) && Number(rate) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(day);
  return (
    <Section title="Add a rate">
      <p className="max-w-prose text-ink-muted">
        For a bank’s rate, or a currency the daily rates do not cover. It applies from its day until a newer rate.
      </p>
      <form
        className="grid max-w-2xl gap-4 sm:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          set.mutate(
            { from, to: base, day, rate, ...(note.trim() ? { note: note.trim() } : {}) },
            {
              onSuccess: () => {
                toast({ tone: 'settled', message: 'Rate saved' });
                setRate('');
                setNote('');
              },
            },
          );
        }}
      >
        <FormField label="Currency">
          {(p) => <OptionSelect {...p} value={from} onValueChange={setFrom} options={currencies.map((c) => ({ value: c, label: c }))} />}
        </FormField>
        <FormField label="Day">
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
        <FormField label={`1 ${from} in ${base}`}>
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={rate}
              placeholder="129.5"
              onChange={(e) => {
                setRate(e.target.value.trim());
              }}
            />
          )}
        </FormField>
        <FormField label="Note">
          {(p) => (
            <Input
              {...p}
              value={note}
              placeholder="Bank rate"
              onChange={(e) => {
                setNote(e.target.value);
              }}
            />
          )}
        </FormField>
        <div className="sm:col-span-4">
          <Button type="submit" disabled={!valid || set.isPending}>
            Save rate
          </Button>
        </div>
      </form>
      {set.error ? <ErrorNote error={set.error} /> : null}
    </Section>
  );
}

function History({ from, to, editable, onClose }: { from: string; to: string; editable: boolean; onClose: () => void }): ReactElement {
  const rows = useRead<Rate[]>('rates.history', { from, to });
  const remove = useWrite<{ from: string; to: string; day: string }>('rates.remove');
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={`${from} to ${to}`}
      description="Newest first. Typed rates win on their day."
    >
      {rows.isLoading ? (
        <Loading />
      ) : (
        <ul aria-label="Rate history" className="max-h-96 overflow-y-auto text-sm">
          {(rows.data ?? []).map((r) => (
            <li key={`${r.day ?? ''}-${r.source ?? ''}`} className="flex items-center gap-3 border-b border-rule py-1.5">
              <span className="w-28 text-ink-muted">{r.day ? formatDate(r.day) : ''}</span>
              <span className="flex-1 tabular-nums">{formatNumber(r.rate ?? '')}</span>
              <span className="text-ink-muted">{sourceLabel(r.source)}</span>
              {editable && r.source === 'workspace' && r.day ? (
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
            </li>
          ))}
        </ul>
      )}
      {remove.error ? <ErrorNote error={remove.error} /> : null}
    </SimpleDialog>
  );
}
