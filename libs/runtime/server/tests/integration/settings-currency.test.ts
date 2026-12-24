/**
 * Settings and currencies end to end (ADR 0025, ADR 0026) on real Postgres, OpenFGA and the engine:
 * workspace settings and the logo, personal preferences, a module's settings read by a model and a
 * sequence, published and typed exchange rates, conversion of money fields on save, reports in the
 * base currency, and the base currency fixed once converted amounts exist.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext, GroupsResult, ReportResult } from '@ew/platform/commands';
import type { RateProvider, RateRow } from '@ew/platform/data';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '../../src';

const PASS = 'a long and memorable passphrase';
const clock = new FixedClock(new Date('2026-12-24T08:00:00Z'));
let t: TestDatabase;
let p: Platform;
let tenant: string;
let owner: string;
let member: string;
const asked: string[] = [];

/** A provider that answers from a table, as Frankfurter would: rates from `base` to each quote. */
const provider: RateProvider = {
  name: 'stub',
  rates: (base, quotes) => {
    asked.push(`${base}:${quotes.join(',')}`);
    const table: Record<string, Record<string, string>> = { USD: { KES: '129.5' }, EUR: { KES: '140.25' } };
    return Promise.resolve(
      quotes.flatMap((q): RateRow[] => {
        const rate = table[base]?.[q];
        return rate ? [{ from: base, to: q, day: '2026-12-23', rate, source: 'stub' }] : [];
      }),
    );
  },
};

const ctxOf = (id: string): CommandContext => {
  const actor: Actor = { type: 'user', id };
  return { tenantId: tenant, actor, access: p.access.for(tenant, actor) };
};
const run = <T = unknown>(command: string, input: unknown, as = owner): Promise<T> =>
  p.bus.execute(ctxOf(as), command, input) as Promise<T>;
async function failure(x: Promise<unknown>): Promise<{ code?: string; message?: string; details?: unknown }> {
  try {
    await x;
    return {};
  } catch (e) {
    return e as { code?: string; message?: string; details?: unknown };
  }
}
const def = (id: string, type: string, props: Record<string, unknown>) => ({ op: 'upsertEntry', entry: { op: 'define', id, type, props } });
const field = (object: string, key: string, type: string, extra: Record<string, unknown> = {}) =>
  def(`field:${object}.${key}`, 'field', { object, key, type, label: key.charAt(0).toUpperCase() + key.slice(1), ...extra });
let version = 0;
async function apply(ops: unknown[]): Promise<void> {
  const r = await run<{ version: number }>('metadata.apply', {
    expectedVersion: version,
    changeSet: { title: 'Setup', source: 'user', ops },
  });
  version = r.version;
}
type Rec = { id: string; version: number; values: Record<string, unknown> };
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

beforeAll(async () => {
  t = await createTestDatabase();
  const o = t.db.owner.options as { connectionString: string };
  const a = t.db.app.options as { connectionString: string };
  p = await createPlatform({
    ownerUrl: o.connectionString,
    appUrl: a.connectionString,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-settings-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
    rateProvider: provider,
  });
  const s = await p.identity.signUp({ email: 'owner@settings.test', password: PASS, displayName: 'Owner', workspaceName: 'Duka' });
  tenant = s.tenantId;
  owner = s.session.user.id;
  await p.access.flush();
  const inv = await run<{ token: string }>('members.invite', { email: 'member@settings.test', role: 'member' });
  const u = await p.identity.signUp({ email: 'member@settings.test', password: PASS, displayName: 'Member', workspaceName: 'X' });
  await p.identity.acceptInvitation(inv.token, u.session.user);
  member = u.session.user.id;
  await p.access.flush();
});
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('workspace settings', () => {
  it('start from defaults, merge changes, and refuse what does not fit with the field named', async () => {
    const s = await run<{ locale: { baseCurrency: string; dateFormat: string }; branding: { palette: { preset: string } } }>(
      'workspace.settings',
      {},
    );
    expect(s.locale.baseCurrency).toBe('USD');
    expect(s.locale.dateFormat).toBe('DD/MM/YYYY');
    expect(s.branding.palette.preset).toBe('epochweave');
    const next = await run<{ name: string; business: Record<string, unknown>; locale: Record<string, unknown>; timeZone: string }>(
      'workspace.update',
      {
        name: 'Duka Ltd',
        business: {
          legalName: 'Duka Limited',
          email: 'hello@duka.test',
          phone: '+254 700 000 000',
          address: { city: 'Nairobi', country: 'KE' },
        },
        locale: { country: 'KE', baseCurrency: 'KES', currencies: ['USD', 'EUR', 'KES'], timeZone: 'Africa/Nairobi' },
        branding: { accent: '#0f766e', palette: { preset: 'colourBlindSafe' }, pins: { Coast: '#d55e00' } },
      },
    );
    expect(next.name).toBe('Duka Ltd');
    expect(next.business['legalName']).toBe('Duka Limited');
    // The base currency is not listed among the others.
    expect(next.locale['currencies']).toEqual(['EUR', 'USD']);
    expect(next.timeZone).toBe('Africa/Nairobi');
    const bad = await failure(run('workspace.update', { locale: { baseCurrency: 'XYZ' } }));
    expect(bad.message).toMatch(/XYZ is not a currency/);
    const badZone = await failure(run('workspace.update', { locale: { timeZone: 'Mars/Olympus' } }));
    expect(badZone.message).toMatch(/not a time zone/);
    const badColour = await failure(run('workspace.update', { branding: { accent: 'teal' } }));
    expect(badColour.code).toBe('VALIDATION_FAILED');
    // Members read settings; only people who manage the workspace change them.
    expect((await run<{ name: string }>('workspace.settings', {}, member)).name).toBe('Duka Ltd');
    expect((await failure(run('workspace.update', { name: 'Mine' }, member))).code).toBe('FORBIDDEN');
  });

  it('suggest the currency and clock of the country a new workspace picks', async () => {
    const s = await p.identity.signUp({ email: 'kampala@settings.test', password: PASS, displayName: 'K', workspaceName: 'Kampala' });
    await p.access.flush();
    const actor: Actor = { type: 'user', id: s.session.user.id };
    const ctx: CommandContext = { tenantId: s.tenantId, actor, access: p.access.for(s.tenantId, actor) };
    const out = (await p.bus.execute(ctx, 'workspace.update', { locale: { country: 'UG' } })) as { locale: Record<string, unknown> };
    expect(out.locale).toMatchObject({ country: 'UG', baseCurrency: 'UGX', timeZone: 'Africa/Kampala' });
  });

  it('keep a PNG logo and refuse SVG or files that are not what they claim', async () => {
    const r = await run<{ logo: string }>('workspace.setLogo', { logo: PNG_1PX });
    expect(r.logo).toMatch(/^data:image\/png;base64,/);
    expect((await run<{ logo: string | null }>('workspace.logo', {}, member)).logo).toBe(r.logo);
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg onload="alert(1)"/>').toString('base64')}`;
    expect((await failure(run('workspace.setLogo', { logo: svg }))).message).toMatch(/PNG, JPEG or WebP/);
    const lying = `data:image/png;base64,${Buffer.from('<svg/>').toString('base64')}`;
    expect((await failure(run('workspace.setLogo', { logo: lying }))).message).toMatch(/PNG, JPEG or WebP/);
    expect((await run<{ logo: string | null }>('workspace.setLogo', { logo: null })).logo).toBeNull();
  });
});

describe('personal preferences', () => {
  it('belong to the person and fall back to the workspace when cleared', async () => {
    expect(await run('me.preferences', {}, member)).toEqual({ theme: 'system' });
    expect(await run('me.setPreferences', { theme: 'dark', dateFormat: 'MM/DD/YYYY' }, member)).toEqual({
      theme: 'dark',
      dateFormat: 'MM/DD/YYYY',
    });
    // Someone else's preferences are untouched.
    expect(await run('me.preferences', {}, owner)).toEqual({ theme: 'system' });
    expect(await run('me.setPreferences', { dateFormat: null }, member)).toEqual({ theme: 'dark' });
    expect((await failure(run('me.setPreferences', { dateFormat: 'DD.MM.YY' }, member))).code).toBe('VALIDATION_FAILED');
  });
});

describe('module settings', () => {
  beforeAll(async () => {
    await apply([
      def('settings:custom', 'settings', {
        label: 'Sales',
        elements: [
          { id: 'invoiceNumbering', label: 'Invoice numbers', group: 'Numbering', type: 'pattern', default: 'S-{####}' },
          { id: 'minimumOrder', label: 'Smallest order', type: 'number', default: '100' },
          {
            id: 'terms',
            label: 'Payment terms',
            type: 'select',
            options: [
              { id: 'net30', label: 'Net 30' },
              { id: 'cash', label: 'Cash' },
            ],
            default: 'cash',
          },
        ],
      }),
      def('object:custom.sale', 'object', { key: 'custom.sale', labelSingular: 'Sale', labelPlural: 'Sales', titleField: 'number' }),
      field('custom.sale', 'number', 'text', {
        sequence: { pattern: 'X-{####}', on: 'create', patternSetting: 'custom.invoiceNumbering' },
      }),
      field('custom.sale', 'date', 'date'),
      field('custom.sale', 'total', 'money', { convert: { date: 'date' } }),
      field('custom.sale', 'note', 'text'),
      def('model:custom.saleRules', 'model', {
        name: 'Sale rules',
        object: 'custom.sale',
        purpose: 'validation',
        on: 'save',
        settings: { minimum: 'custom.minimumOrder', base: 'workspace.baseCurrency' },
        rates: { marketRate: { amount: ['total'], date: 'date' } },
        elements: [
          { id: 'total', kind: 'input', name: 'total', type: 'money' },
          { id: 'minimum', kind: 'input', name: 'minimum', type: 'number' },
          { id: 'base', kind: 'input', name: 'base', type: 'text' },
          { id: 'marketRate', kind: 'input', name: 'marketRate', type: 'number' },
          {
            id: 'big',
            kind: 'check',
            name: 'big',
            formula: 'ISBLANK(total) OR ISBLANK(marketRate) OR AMOUNT(total) * marketRate >= minimum',
            message: 'A sale is at least the smallest order',
          },
          { id: 'known', kind: 'check', name: 'known', formula: 'base = "KES"', message: 'The base currency is KES' },
        ],
      }),
    ]);
  });

  it('list with their defaults, change through the pipeline, and refuse values that do not fit', async () => {
    const list = await run<{ modules: { module: string; settings: { name: string; effective: unknown }[] }[] }>(
      'settings.list',
      {},
      member,
    );
    const sales = list.modules.find((x) => x.module === 'custom');
    expect(sales?.settings.map((x) => [x.name, x.effective])).toEqual([
      ['custom.invoiceNumbering', 'S-{####}'],
      ['custom.minimumOrder', '100'],
      ['custom.terms', 'cash'],
    ]);
    const before = version;
    const r = await run<{ version: number }>('settings.set', { module: 'custom', setting: 'invoiceNumbering', value: 'INV-{YYYY}-{###}' });
    expect(r.version).toBeGreaterThan(before);
    version = r.version;
    version = (await run<{ version: number }>('settings.set', { module: 'custom', setting: 'terms', value: 'net30' })).version;
    // The first value is kept when the second is set: one tenant entry holds both.
    const again = await run<{ modules: { module: string; settings: { name: string; effective: unknown }[] }[] }>('settings.list', {});
    expect(again.modules.find((x) => x.module === 'custom')?.settings.map((x) => x.effective)).toEqual([
      'INV-{YYYY}-{###}',
      '100',
      'net30',
    ]);
    expect((await failure(run('settings.set', { module: 'custom', setting: 'terms', value: 'later' }))).message).toMatch(
      /one of Net 30, Cash/,
    );
    expect((await failure(run('settings.set', { module: 'custom', setting: 'invoiceNumbering', value: 'NO-NUMBER' }))).message).toMatch(
      /exactly one number/,
    );
    expect((await failure(run('settings.set', { module: 'custom', setting: 'terms', value: 'cash' }, member))).code).toBe('FORBIDDEN');
  });

  it('give numbers from the pattern in settings, and models read settings by name', async () => {
    const r = await run<Rec>('records.create', {
      object: 'custom.sale',
      values: { date: '2026-12-20', total: { amount: '500', currency: 'KES' } },
    });
    expect(r.values['number']).toBe('INV-2026-001');
    // A model reads the smallest order from the settings: 50 KES is under it.
    const small = await failure(
      run('records.create', { object: 'custom.sale', values: { date: '2026-12-20', total: { amount: '50', currency: 'KES' } } }),
    );
    expect(small.message).toMatch(/at least the smallest order/);
    version = (await run<{ version: number }>('settings.set', { module: 'custom', setting: 'minimumOrder', value: '10' })).version;
    const ok = await run<Rec>('records.create', {
      object: 'custom.sale',
      values: { date: '2026-12-20', total: { amount: '50', currency: 'KES' } },
    });
    expect(ok.values['number']).toBe('INV-2026-002');
  });

  it('refuse settings, sequences and models that point at nothing', async () => {
    const r = await failure(
      run('metadata.apply', {
        expectedVersion: version,
        changeSet: {
          title: 'Broken',
          source: 'user',
          ops: [
            field('custom.sale', 'ref', 'text', { sequence: { pattern: 'R-{#}', on: 'create', patternSetting: 'custom.minimumOrder' } }),
            def('model:custom.broken', 'model', {
              name: 'Broken',
              object: 'custom.sale',
              purpose: 'validation',
              on: 'save',
              settings: { x: 'custom.nothing' },
              elements: [{ id: 'x', kind: 'input', name: 'x', type: 'text' }],
            }),
          ],
        },
      }),
    );
    const messages = JSON.stringify(r.details);
    expect(messages).toMatch(/not a pattern setting/);
    expect(messages).toMatch(/setting \\"custom.nothing\\", which does not exist/);
  });
});

describe('exchange rates and conversion', () => {
  it('fetch published rates once per currency, list them, and let a typed rate win', async () => {
    const r = await run<{ stored: number; failed: string[] }>('rates.refresh', {});
    expect(r).toEqual({ stored: 2, failed: [] });
    expect(asked.sort()).toEqual(['EUR:KES', 'USD:KES']);
    expect((await failure(run('rates.refresh', {}))).message).toMatch(/less than a minute ago/);
    const list = await run<{ base: string; rates: { from: string; rate: string; source: string; day: string }[] }>(
      'rates.list',
      {},
      member,
    );
    expect(list.base).toBe('KES');
    expect(list.rates.map((x) => [x.from, x.rate, x.source, x.day])).toEqual([
      ['EUR', '140.25', 'stub', '2026-12-23'],
      ['USD', '129.5', 'stub', '2026-12-23'],
    ]);
    await run('rates.set', { from: 'USD', to: 'KES', day: '2026-12-23', rate: '130', note: 'Bank rate' });
    const after = await run<{ rates: { from: string; rate: string; source: string }[] }>('rates.list', {});
    expect(after.rates.find((x) => x.from === 'USD')).toMatchObject({ rate: '130', source: 'workspace' });
    expect((await failure(run('rates.set', { from: 'USD', to: 'KES', day: '2026-12-23', rate: '131' }, member))).code).toBe('FORBIDDEN');
    // The inverse pair answers when only the other direction is known.
    expect(await p.rates.rate(tenant, 'KES', 'EUR', '2026-12-24')).toBe('0.007130124777');
    // Before any rate there is none.
    expect(await p.rates.rate(tenant, 'USD', 'KES', '2026-01-01')).toBeNull();
    const history = await run<{ rate: string; source: string }[]>('rates.history', { from: 'USD', to: 'KES' });
    expect(history.map((x) => [x.rate, x.source])).toEqual([
      ['130', 'workspace'],
      ['129.5', 'stub'],
    ]);
  });

  let usd: Rec;
  it('store the rate and the base amount on save, keep a typed rate, and refresh on a new currency', async () => {
    usd = await run<Rec>('records.create', {
      object: 'custom.sale',
      values: { date: '2026-12-24', total: { amount: '10.03', currency: 'USD' } },
    });
    expect(usd.values['totalRate']).toBe('130');
    expect(usd.values['totalBase']).toEqual({ amount: '1303.9', currency: 'KES' });
    const typed = await run<Rec>('records.update', {
      object: 'custom.sale',
      id: usd.id,
      version: usd.version,
      values: { totalRate: '129' },
    });
    expect(typed.values['totalBase']).toEqual({ amount: '1293.87', currency: 'KES' });
    // Another field changes: the typed rate stays.
    const kept = await run<Rec>('records.update', {
      object: 'custom.sale',
      id: usd.id,
      version: typed.version,
      values: { note: 'Thanks' },
    });
    expect(kept.values['totalRate']).toBe('129');
    // A new currency takes the day's rate again.
    const euro = await run<Rec>('records.update', {
      object: 'custom.sale',
      id: usd.id,
      version: kept.version,
      values: { total: { amount: '10', currency: 'EUR' } },
    });
    expect(euro.values['totalRate']).toBe('140.25');
    expect(euro.values['totalBase']).toEqual({ amount: '1402.5', currency: 'KES' });
    usd = euro;
    // The model's market rate input saw the day's rate (10 EUR is above the smallest order).
    const kes = await run<Rec>('records.create', {
      object: 'custom.sale',
      values: { date: '2026-12-24', total: { amount: '700', currency: 'KES' } },
    });
    expect(kes.values['totalRate']).toBe('1');
    expect(kes.values['totalBase']).toEqual({ amount: '700', currency: 'KES' });
  });

  it('refuse a save that needs a rate nobody has, naming the pair and the day', async () => {
    const r = await failure(
      run('records.create', { object: 'custom.sale', values: { date: '2026-01-05', total: { amount: '5', currency: 'USD' } } }),
    );
    expect(r.message).toMatch(/No USD → KES rate on or before 2026-01-05/);
    // A typed rate is enough.
    const ok = await run<Rec>('records.create', {
      object: 'custom.sale',
      values: { date: '2026-01-05', total: { amount: '5', currency: 'USD' }, totalRate: '128' },
    });
    expect(ok.values['totalBase']).toEqual({ amount: '640', currency: 'KES' });
  });

  it('report money in the base currency, converting what is not converted inside the query', async () => {
    await apply([
      def('object:custom.expense', 'object', {
        key: 'custom.expense',
        labelSingular: 'Expense',
        labelPlural: 'Expenses',
        titleField: 'what',
      }),
      field('custom.expense', 'what', 'text'),
      field('custom.expense', 'day', 'date'),
      field('custom.expense', 'amount', 'money'),
      def('report:custom.money', 'report', {
        name: 'Money',
        period: 'asOf',
        datasets: {
          sales: {
            kind: 'groups',
            object: 'custom.sale',
            dimensions: [],
            measures: [{ id: 'total', label: 'Total', op: 'sum', field: 'total' }],
          },
          spend: {
            kind: 'groups',
            object: 'custom.expense',
            date: 'day',
            dimensions: [],
            measures: [{ id: 'amount', label: 'Spent', op: 'sum', field: 'amount' }],
          },
        },
        elements: [
          { id: 'a', kind: 'kpi', dataset: 'sales', measure: 'total', width: 6 },
          { id: 'b', kind: 'kpi', dataset: 'spend', measure: 'amount', width: 6 },
        ],
      }),
    ]);
    await run('records.create', {
      object: 'custom.expense',
      values: { what: 'Fuel', day: '2026-12-23', amount: { amount: '20', currency: 'USD' } },
    });
    await run('records.create', {
      object: 'custom.expense',
      values: { what: 'Tea', day: '2026-12-23', amount: { amount: '300', currency: 'KES' } },
    });
    const r = await run<ReportResult>('reports.run', { report: 'report:custom.money', to: '2026-12-31' });
    const total = (id: string, m: string) => (r.datasets[id] as GroupsResult).total.values[m];
    const currencyOf = (id: string, m: string) => (r.datasets[id] as GroupsResult).measures.find((x) => x.id === m)?.currency;
    // Sales: 500 + 50 + 1402.50 + 700 + 640 KES, from the stored base amounts.
    expect([total('sales', 'total'), currencyOf('sales', 'total')]).toEqual(['3292.50', 'KES']);
    // Expenses: 20 USD at the typed 130 on the 23rd, plus 300 KES.
    expect([total('spend', 'amount'), currencyOf('spend', 'amount')]).toEqual(['2900.00', 'KES']);
    await run('records.create', {
      object: 'custom.expense',
      values: { what: 'Old', day: '2025-06-01', amount: { amount: '1', currency: 'USD' } },
    });
    expect((await failure(run('reports.run', { report: 'report:custom.money', to: '2026-12-31' }))).message).toMatch(
      /No USD → KES rate on or before 2025-06-01/,
    );
  });

  it('keep the base currency once converted amounts exist', async () => {
    const r = await failure(run('workspace.update', { locale: { baseCurrency: 'USD' } }));
    expect(r.code).toBe('CONFLICT');
    expect(r.message).toMatch(/Sale records already hold amounts converted to KES/);
  });
});
