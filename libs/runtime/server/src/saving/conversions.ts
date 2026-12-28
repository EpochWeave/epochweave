import type { CommandContext } from '@ew/platform/commands';
import type { ObjectModel } from '@ew/platform/data';
import { sameValue } from '@ew/runtime/flows';
import { currencyExponent, DomainError, multiplyRound } from '@ew/shared/utils';
import { type SavingDeps, dayOf } from './deps';

/**
 * Companion values of money fields marked `convert` (ADR 0026): the rate to the base currency and
 * the amount in it. The rate is looked up when it is empty, or when the currency or the date
 * changed; a rate the person typed in this write stays; a locked record keeps its rate.
 */
export function moneyConversions({ settings, rates, clock }: SavingDeps) {
  return async (
    ctx: CommandContext,
    m: ObjectModel,
    values: Readonly<Record<string, unknown>>,
    opts: { before?: Readonly<Record<string, unknown>>; typed?: ReadonlySet<string>; createdAt?: string; locked?: boolean } = {},
  ): Promise<Record<string, unknown>> => {
    const fields = m.fields.filter((f) => f.type === 'money' && f.convert !== undefined);
    if (fields.length === 0) return {};
    const ws = await settings.get(ctx.tenantId);
    const base = ws.locale.baseCurrency;
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      const rk = `${f.key}Rate`;
      const bk = `${f.key}Base`;
      if (opts.typed?.has(bk) === true)
        throw new DomainError('VALIDATION_FAILED', `${f.label} in base currency is calculated from the amount and its rate`, { field: bk });
      const amount = values[f.key] as { amount: string; currency: string } | null | undefined;
      if (amount === null || amount === undefined || typeof amount !== 'object') {
        if (values[rk] != null) out[rk] = null;
        if (values[bk] != null) out[bk] = null;
        continue;
      }
      const dateKey = f.convert?.date;
      const dated = dateKey !== undefined ? values[dateKey] : (opts.createdAt ?? clock.now().toISOString());
      const day = dayOf(dated, ws.timeZone, clock);
      const prev = opts.before?.[f.key] as { currency?: string } | null | undefined;
      const current = values[rk];
      const typed = opts.typed?.has(rk) === true && typeof current === 'string' && current !== '';
      const moved =
        !opts.before ||
        prev?.currency !== amount.currency ||
        (dateKey !== undefined && JSON.stringify(opts.before[dateKey]) !== JSON.stringify(values[dateKey]));
      let rate: string | null = typeof current === 'string' && current !== '' ? current : null;
      if (amount.currency === base) rate = '1';
      else if (!typed && (rate === null || (moved && !opts.locked))) {
        rate = await rates.rate(ctx.tenantId, amount.currency, base, day);
        if (rate === null)
          throw new DomainError(
            'VALIDATION_FAILED',
            `No ${amount.currency} → ${base} rate on or before ${day}. Add one in Settings > Currencies, or type the rate for ${f.label}.`,
            { field: rk },
          );
      }
      if (rate === null) continue;
      const baseAmount = { amount: multiplyRound(amount.amount, rate, currencyExponent(base)), currency: base };
      if (!sameValue(values[rk], rate) || typeof values[rk] !== 'string') out[rk] = rate;
      if (!sameValue(values[bk], baseAmount)) out[bk] = baseAmount;
    }
    return out;
  };
}
