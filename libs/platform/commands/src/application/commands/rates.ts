import { z } from 'zod';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand } from '../../domain/command';
import { currency, isoDay } from './schemas';
import type { WorkspaceSettingsPort } from './settings';

/** What the rate commands need (implemented by @ew/platform/data's ExchangeRates and the runtime). */
export interface RatesPort {
  latest(tenantId: string, base: string, currencies: readonly string[], day: string): Promise<unknown[]>;
  /** Every currency with a rate to or from the base currency on or before a day. */
  currencies(tenantId: string, base: string, day: string): Promise<string[]>;
  history(tenantId: string, from: string, to: string, limit?: number): Promise<unknown[]>;
  set(tenantId: string, input: { from: string; to: string; day: string; rate: string; note?: string }, actor: unknown): Promise<unknown>;
  remove(tenantId: string, from: string, to: string, day: string): Promise<boolean>;
  /** Fetch published rates for the workspace's currencies now; undefined when fetching is off. */
  refresh?(tenantId: string): Promise<{ stored: number; failed: string[] }>;
  /** The provider's name, or undefined when fetching is off. */
  provider?: string;
}

/** Exchange rates (ADR 0026): what the workspace converts at, and the rates it types itself. */
export function ratesCommands(deps: {
  rates: RatesPort;
  settings: Pick<WorkspaceSettingsPort, 'get'>;
  today: (tenantId: string) => Promise<string>;
}): AnyCommand[] {
  return [
    defineCommand({
      name: 'rates.list',
      title: 'Exchange rates',
      description:
        'The base currency and the rate of every currency to it on a day (default today): the newest on or before it, with its day and where it came from (a provider, or "workspace" for a rate typed here).',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Currencies', ai: true },
      input: z.object({ day: isoDay.optional() }),
      handler: async (ctx, i) => {
        const s = await deps.settings.get(ctx.tenantId);
        const day = i.day ?? (await deps.today(ctx.tenantId));
        const base = s.locale.baseCurrency;
        const currencies = await deps.rates.currencies(ctx.tenantId, base, day);
        return {
          base,
          currencies,
          day,
          provider: deps.rates.provider ?? null,
          rates: await deps.rates.latest(ctx.tenantId, base, currencies, day),
        };
      },
    }),
    defineCommand({
      name: 'rates.history',
      title: 'Rate history',
      description: 'Rates of one currency pair, newest first: typed and published.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Currencies > a currency', ai: true },
      input: z.object({ from: currency, to: currency, limit: z.number().int().min(1).max(400).optional() }),
      handler: (ctx, i) => deps.rates.history(ctx.tenantId, i.from, i.to, i.limit),
    }),
    defineCommand({
      name: 'rates.set',
      title: 'Set a rate',
      description:
        'Type the rate from one currency to another for a day (1 from = rate to). It wins over the published rate of that day and applies until a newer rate.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: true,
      surfaces: { ui: 'Settings > Currencies > Add a rate', ai: true },
      input: z.object({
        from: currency,
        to: currency,
        day: isoDay,
        rate: z.string().regex(/^\d{1,18}(\.\d{1,12})?$/, 'A number above zero with up to 12 decimals'),
        note: z.string().max(300).optional(),
      }),
      handler: (ctx, i) => deps.rates.set(ctx.tenantId, i, ctx.actor),
    }),
    defineCommand({
      name: 'rates.remove',
      title: 'Remove a typed rate',
      description: 'Remove a rate typed for a day; the published rate applies again.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: true,
      destructive: true,
      surfaces: { ui: 'Settings > Currencies > a rate', ai: true },
      input: z.object({ from: currency, to: currency, day: isoDay }),
      handler: async (ctx, i) => ({ removed: await deps.rates.remove(ctx.tenantId, i.from, i.to, i.day) }),
    }),
    defineCommand({
      name: 'rates.refresh',
      title: 'Fetch rates now',
      description: 'Fetch published rates to the base currency now, at most once a minute.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: true,
      surfaces: { ui: 'Settings > Currencies > Refresh', ai: true },
      input: z.object({}),
      handler: async (ctx) => {
        if (!deps.rates.refresh)
          throw new DomainError('CONFLICT', 'Fetching rates is turned off for this installation; type rates instead');
        return deps.rates.refresh(ctx.tenantId);
      },
    }),
  ];
}
