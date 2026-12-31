/** Calculations made without code end to end: the three everyday ones, changes to them, and existing records. */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { SecretBox } from '@ew/platform/secrets';
import { createTestDatabase, tenantSchema, type TestDatabase } from '@ew/platform/tenancy';
import type { Calculation } from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import { createPlatform, type Platform, type RecalculationStatus } from '../../src';

const PASS = 'a long and memorable passphrase';
const KES = (amount: string) => ({ amount, currency: 'KES' });
type Props = Record<string, unknown>;
type Draft = Omit<Calculation, 'sums' | 'empty' | 'round'> & Partial<Calculation>;
const define = (id: string, type: string, props: Props) => ({ op: 'upsertEntry', entry: { op: 'define', id, type, props } });
const object = (key: string, one: string, many: string) =>
  define(`object:custom.${key}`, 'object', { key: `custom.${key}`, labelSingular: one, labelPlural: many, titleField: 'name' });
const field = (of: string, key: string, type: string, label: string, more: Props = {}) =>
  define(`field:custom.${of}.${key}`, 'field', { object: `custom.${of}`, key, type, label, ...more });

interface Person {
  readonly ws: string;
  readonly id: string;
}
interface Tried {
  readonly problems: readonly { readonly message: string; readonly start?: number; readonly end?: number; readonly instead?: string }[];
  readonly type?: string;
  readonly field?: Props;
  readonly model?: { readonly id: string; readonly props: Props };
  readonly example?: { readonly result?: unknown; readonly used?: Props; readonly problem?: string };
}
let t: TestDatabase;
let p: Platform;
const run = <T>(who: Person, name: string, input: unknown = {}): Promise<T> => {
  const actor = { type: 'user' as const, id: who.id };
  return p.bus.execute({ tenantId: who.ws, actor, access: p.access.for(who.ws, actor) }, name, input) as Promise<T>;
};
const failure = async (work: Promise<unknown>): Promise<DomainError> => {
  const e = await work.then(
    () => undefined,
    (x: unknown) => x,
  );
  if (e instanceof DomainError) return e;
  throw new Error(`expected a refusal, got ${String(e)}`);
};
let people = 0;
async function member(of: Person, role: string): Promise<Person> {
  people += 1;
  const { token } = await run<{ token: string }>(of, 'members.invite', { email: `m${String(people)}@calc.test`, role });
  const s = await p.identity.joinByInvitation({ token, displayName: 'Member', password: PASS });
  await p.access.settle();
  return { ws: of.ws, id: s.session.user.id };
}
const version = async (who: Person): Promise<number> => (await run<{ version: number }>(who, 'metadata.resolved')).version;
const apply = async (who: Person, ...ops: unknown[]): Promise<unknown> =>
  run(who, 'metadata.apply', { expectedVersion: await version(who), changeSet: { title: 'Change', source: 'user', ops } });
const create = (who: Person, of: string, values: Props): Promise<RecordJson> =>
  run(who, 'records.create', { object: `custom.${of}`, values });
const get = (who: Person, of: string, id: string): Promise<RecordJson> => run(who, 'records.get', { object: `custom.${of}`, id });
const update = async (who: Person, of: string, id: string, values: Props): Promise<RecordJson> =>
  run(who, 'records.update', { object: `custom.${of}`, id, version: (await get(who, of, id)).version, values });
const remove = async (who: Person, of: string, id: string): Promise<unknown> =>
  run(who, 'records.delete', { object: `custom.${of}`, id, version: (await get(who, of, id)).version });
/** Bring back what was deleted last. */
async function restore(who: Person, of: string): Promise<RecordJson> {
  const gone = await run<{ records: { record: RecordJson }[] }>(who, 'records.deleted', { object: `custom.${of}`, limit: 1 });
  const last = gone.records[0]?.record;
  return run(who, 'records.restore', { object: `custom.${of}`, id: last?.id, version: last?.version });
}
const move = async (who: Person, of: string, id: string, event: string): Promise<RecordJson> =>
  run(who, 'records.transition', { object: `custom.${of}`, id, version: (await get(who, of, id)).version, event });
const attempt = (who: Person, of: string, label: string, draft: Draft, id?: string): Promise<Tried> =>
  run(who, 'calculations.try', {
    object: `custom.${of}`,
    label,
    calculation: { sums: {}, empty: 'blank', round: true, ...draft },
    ...(id !== undefined ? { id } : {}),
  });
/** Try it and save what comes back, as the Builder does. */
async function calculate(who: Person, of: string, label: string, draft: Draft): Promise<unknown> {
  const made = await attempt(who, of, label, draft);
  if (!made.field || !made.model) throw new Error(made.problems.map((x) => x.message).join('; '));
  return apply(who, define(`field:custom.${of}.${draft.field}`, 'field', made.field), define(made.model.id, 'model', made.model.props));
}
const workThrough = async (): Promise<number> => {
  let turns = 0;
  while (await p.recalculations.runNext()) turns += 1;
  return turns;
};
const status = async (who: Person): Promise<RecalculationStatus[]> =>
  (await run<{ objects: RecalculationStatus[] }>(who, 'calculations.status')).objects;

const linesOf = { measure: 'sum', object: 'custom.line', via: 'invoice', field: 'total' } as const;
const LINE_TOTAL: Draft = { field: 'total', formula: 'qty * price' };
const INVOICE_TOTAL: Draft = { field: 'total', formula: 'lines', sums: { lines: linesOf } };
const BALANCE: Draft = {
  field: 'balance',
  formula: 'invoiced - paid',
  sums: {
    invoiced: { measure: 'sum', object: 'custom.invoice', via: 'customer', field: 'total', only: { field: 'status', values: ['sent'] } },
    paid: { measure: 'sum', object: 'custom.payment', via: 'customer', field: 'amount' },
  },
};

/** Customers, their invoices with lines, and payments; an invoice is a draft until it is sent, and closing it locks it. */
async function shop(calculated = true): Promise<Person> {
  people += 1;
  const s = await p.identity.signUp({ email: `o${String(people)}@calc.test`, password: PASS, displayName: 'Owner', workspaceName: 'Shop' });
  await p.access.settle();
  const who = { ws: s.tenantId, id: s.session.user.id };
  const invoiceStages = [
    { id: 'draft', value: 'draft', label: 'Draft' },
    { id: 'sent', value: 'sent', label: 'Sent' },
    { id: 'closed', value: 'closed', label: 'Closed' },
  ];
  await apply(
    who,
    object('customer', 'Customer', 'Customers'),
    field('customer', 'name', 'text', 'Name', { required: true }),
    object('invoice', 'Invoice', 'Invoices'),
    field('invoice', 'name', 'text', 'Name', { required: true }),
    field('invoice', 'customer', 'relation', 'Customer', { target: 'custom.customer' }),
    field('invoice', 'status', 'status', 'Status', { options: invoiceStages }),
    define('flow:custom.invoice', 'flow', {
      object: 'custom.invoice',
      field: 'status',
      name: 'Invoice',
      initial: 'draft',
      states: {
        draft: { label: 'Draft', on: { send: { target: 'sent', label: 'Send' } } },
        sent: { label: 'Sent', on: { recall: { target: 'draft', label: 'Recall' }, close: { target: 'closed', label: 'Close' } } },
        closed: { label: 'Closed', lock: true },
      },
    }),
    object('line', 'Line', 'Lines'),
    field('line', 'name', 'text', 'Name', { required: true }),
    field('line', 'invoice', 'relation', 'Invoice', { target: 'custom.invoice' }),
    field('line', 'qty', 'integer', 'Quantity'),
    field('line', 'price', 'money', 'Price'),
    object('payment', 'Payment', 'Payments'),
    field('payment', 'name', 'text', 'Name', { required: true }),
    field('payment', 'customer', 'relation', 'Customer', { target: 'custom.customer' }),
    field('payment', 'amount', 'money', 'Amount'),
  );
  if (calculated) {
    await calculate(who, 'line', 'Total', LINE_TOTAL);
    await calculate(who, 'invoice', 'Total', INVOICE_TOTAL);
    await calculate(who, 'customer', 'Balance', BALANCE);
    await workThrough();
  }
  return who;
}

beforeAll(async () => {
  t = await createTestDatabase();
  p = await createPlatform({
    schema: { ownerUrl: t.urls.ownerUrl },
    systemUrl: t.urls.systemUrl,
    appUrl: t.urls.appUrl,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-calc-test-${randomBytes(6).toString('hex')}`,
    },
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
  });
}, 120_000);
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('line total, document total and outstanding balance', () => {
  it('stay right after every kind of change', async () => {
    const who = await shop();
    const customer = await create(who, 'customer', { name: 'Achieng' });
    expect(customer.values['balance']).toEqual(null);
    const invoice = await create(who, 'invoice', { name: 'I-1', customer: customer.id });
    const line = await create(who, 'line', { name: 'Tents', invoice: invoice.id, qty: 3, price: KES('1250.5') });
    expect(line.values['total']).toEqual(KES('3751.5'));
    const chairs = await create(who, 'line', { name: 'Chairs', invoice: invoice.id, qty: 10, price: KES('20') });
    const total = async () => (await get(who, 'invoice', invoice.id)).values['total'];
    const balance = async () => (await get(who, 'customer', customer.id)).values['balance'];
    expect(await total()).toEqual(KES('3951.5'));
    // A draft is not owed yet; sending it makes it so.
    expect(await balance()).toEqual(null);
    await move(who, 'invoice', invoice.id, 'send');
    expect(await balance()).toEqual(KES('3951.5'));
    const paid = await create(who, 'payment', { name: 'M-Pesa', customer: customer.id, amount: KES('1000') });
    expect(await balance()).toEqual(KES('2951.5'));

    await update(who, 'line', chairs.id, { qty: 20 });
    expect([await total(), await balance()]).toEqual([KES('4151.5'), KES('3151.5')]);
    await remove(who, 'line', chairs.id);
    expect([await total(), await balance()]).toEqual([KES('3751.5'), KES('2751.5')]);
    await restore(who, 'line');
    expect([await total(), await balance()]).toEqual([KES('4151.5'), KES('3151.5')]);
    await move(who, 'invoice', invoice.id, 'recall');
    await move(who, 'invoice', invoice.id, 'send');
    expect(await balance()).toEqual(KES('3151.5'));

    // Moved to someone else: both are worked out.
    const other = await create(who, 'customer', { name: 'Baraka' });
    await update(who, 'payment', paid.id, { customer: other.id });
    expect(await balance()).toEqual(KES('4151.5'));
    expect((await get(who, 'customer', other.id)).values['balance']).toEqual(KES('-1000'));
    // Nobody types into a calculated field.
    expect((await update(who, 'line', line.id, { total: KES('1') })).values['total']).toEqual(KES('3751.5'));
  });

  it('are right again when a record comes back after its lines changed', async () => {
    const who = await shop();
    const invoice = await create(who, 'invoice', { name: 'I-1' });
    const line = await create(who, 'line', { name: 'a', invoice: invoice.id, qty: 1, price: KES('100') });
    await remove(who, 'invoice', invoice.id);
    await update(who, 'line', line.id, { qty: 3 });
    expect((await restore(who, 'invoice')).values['total']).toEqual(KES('300'));
  });

  it('hold when two people change one invoice at the same moment', async () => {
    const who = await shop();
    const customer = await create(who, 'customer', { name: 'Achieng' });
    const invoice = await create(who, 'invoice', { name: 'I-1', customer: customer.id });
    await move(who, 'invoice', invoice.id, 'send');
    await Promise.all(
      Array.from({ length: 6 }, (_, i) => create(who, 'line', { name: String(i), invoice: invoice.id, qty: 1, price: KES('100') })),
    );
    expect((await get(who, 'invoice', invoice.id)).values['total']).toEqual(KES('600'));
    expect((await get(who, 'customer', customer.id)).values['balance']).toEqual(KES('600'));
  });

  it('hold when payments are moved between customers in both directions at once', async () => {
    const who = await shop();
    const [a, b] = [await create(who, 'customer', { name: 'A' }), await create(who, 'customer', { name: 'B' })];
    const [from, to] = [[] as string[], [] as string[]];
    for (let i = 0; i < 5; i += 1) {
      from.push((await create(who, 'payment', { name: 'a', customer: a.id, amount: KES('100') })).id);
      to.push((await create(who, 'payment', { name: 'b', customer: b.id, amount: KES('10') })).id);
    }
    await Promise.all([
      ...from.map((id) => update(who, 'payment', id, { customer: b.id })),
      ...to.map((id) => update(who, 'payment', id, { customer: a.id })),
    ]);
    const balance = async (id: string) => (await get(who, 'customer', id)).values['balance'];
    expect([await balance(a.id), await balance(b.id)]).toEqual([KES('-50'), KES('-500')]);
  });

  it('are saved by a second try when the database undoes the first to end a deadlock', async () => {
    const who = await shop();
    const customer = await create(who, 'customer', { name: 'A' });
    const payment = await create(who, 'payment', { name: 'a', customer: customer.id, amount: KES('100') });
    const schema = tenantSchema(who.ws);
    const other = await t.owner.connect();
    try {
      await other.query('BEGIN');
      await other.query(`SELECT 1 FROM ${schema}.custom__customer WHERE id = $1 FOR UPDATE`, [customer.id]);
      const saving = update(who, 'payment', payment.id, { amount: KES('70') });
      // The save holds the payment and waits for the customer; now the other one wants the payment.
      await expect
        .poll(
          async () =>
            (await other.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()")).rowCount,
        )
        .toBe(1);
      await other.query(`SELECT 1 FROM ${schema}.custom__payment WHERE id = $1 FOR UPDATE`, [payment.id]);
      await other.query('ROLLBACK');
      expect((await saving).values['amount']).toEqual(KES('70'));
    } finally {
      other.release();
    }
    expect((await get(who, 'customer', customer.id)).values['balance']).toEqual(KES('-70'));
  });

  it('follow an import, for every record its rows link to', async () => {
    const who = await shop();
    const customers = await Promise.all(['A', 'B', 'C'].map((name) => create(who, 'customer', { name })));
    const rows = customers.flatMap((c, i) => [1, 2].map((n) => ({ name: 'x', customer: c.id, amount: `${String(n * 10 ** i)} KES` })));
    expect(await run(who, 'records.import', { object: 'custom.payment', rows })).toMatchObject({ ok: true, created: 6 });
    const balances = await Promise.all(customers.map(async (c) => (await get(who, 'customer', c.id)).values['balance']));
    expect(balances).toEqual([KES('-3'), KES('-30'), KES('-300')]);
  });

  it('refuses a save that cannot be worked out, and says why', async () => {
    const who = await shop();
    const invoice = await create(who, 'invoice', { name: 'I-1' });
    await create(who, 'line', { name: 'a', invoice: invoice.id, qty: 1, price: KES('5') });
    const e = await failure(create(who, 'line', { name: 'b', invoice: invoice.id, qty: 1, price: { amount: '5', currency: 'USD' } }));
    expect(e.message).toMatch(/KES|USD|currenc/);
    expect((await get(who, 'invoice', invoice.id)).values['total']).toEqual(KES('5'));
    // Refused means nothing of it stayed.
    const lines = await run<{ records: RecordJson[] }>(who, 'records.list', { object: 'custom.line' });
    expect(lines.records.map((r) => r.values['name'])).toEqual(['a']);
  });
});

describe('a line that reads the record it is part of', () => {
  /** Lines priced for the days of their invoice. */
  async function hires(): Promise<Person> {
    const who = await shop();
    const part = { target: 'custom.invoice', parent: true };
    await apply(who, field('line', 'invoice', 'relation', 'Invoice', part), field('invoice', 'days', 'integer', 'Days'));
    await calculate(who, 'line', 'Total', { field: 'total', formula: 'qty * price * invoice.days' });
    await workThrough();
    return who;
  }

  /** Save again after someone else was first, as the screen asks people to. */
  const until = async (save: () => Promise<unknown>): Promise<unknown> =>
    save().catch((e: unknown) => {
      if (e instanceof DomainError && e.code === 'VERSION_CONFLICT') return until(save);
      throw e;
    });

  it('follows when that changes, and everything above it follows too', async () => {
    const who = await hires();
    const asha = await create(who, 'customer', { name: 'Asha' });
    const inv = await create(who, 'invoice', { name: 'H-1', customer: asha.id, days: 5 });
    const other = await create(who, 'invoice', { name: 'H-2', customer: asha.id, days: 1 });
    const line = await create(who, 'line', { name: 'Mixer', invoice: inv.id, qty: 2, price: KES('2000') });
    const alone = await create(who, 'line', { name: 'Mixer', invoice: other.id, qty: 1, price: KES('100') });
    expect(line.values['total']).toEqual(KES('20000'));
    await move(who, 'invoice', inv.id, 'send');

    await update(who, 'invoice', inv.id, { days: 10 });
    expect((await get(who, 'line', line.id)).values['total']).toEqual(KES('40000'));
    expect((await get(who, 'invoice', inv.id)).values['total']).toEqual(KES('40000'));
    expect((await get(who, 'customer', asha.id)).values['balance']).toEqual(KES('40000'));
    expect((await get(who, 'line', alone.id)).version).toBe(alone.version);

    await update(who, 'line', line.id, { invoice: other.id });
    expect((await get(who, 'invoice', other.id)).values['total']).toEqual(KES('4100'));
    await update(who, 'invoice', other.id, { days: null });
    expect((await get(who, 'line', line.id)).values['total'] ?? null).toBeNull();
  });

  it('is right when the invoice changes at the moment a line is added', async () => {
    const who = await hires();
    for (let n = 0; n < 12; n++) {
      const inv = await create(who, 'invoice', { name: `H-${String(n)}`, days: 2 });
      await Promise.all([
        until(() => update(who, 'invoice', inv.id, { days: 7 })),
        create(who, 'line', { name: 'Tent', invoice: inv.id, qty: 1, price: KES('100') }),
        create(who, 'line', { name: 'Chairs', invoice: inv.id, qty: 3, price: KES('100') }),
      ]);
      expect((await get(who, 'invoice', inv.id)).values['total']).toEqual(KES('2800'));
    }
  });

  it('is offered by name, refuses other links and circles, and works out what is there', async () => {
    const who = await hires();
    expect((await attempt(who, 'line', 'Total', { field: 'total', formula: 'qty * invoice.dayz' })).problems[0]?.instead).toBe(
      'invoice.days',
    );
    expect((await attempt(who, 'invoice', 'X', { field: 'x', formula: 'customer.balance' })).problems.map((x) => x.message)).toContain(
      '“customer.balance” is on another record. Give this record a field that is copied from it, and use that',
    );
    const circle = await attempt(who, 'line', 'Share', { field: 'total', formula: 'invoice.total' });
    expect(circle.problems[0]?.message).toContain('This goes round in a circle');

    const inv = await create(who, 'invoice', { name: 'H-1', days: 3 });
    const line = await create(who, 'line', { name: 'Tent', invoice: inv.id, qty: 1, price: KES('100') });
    const tried = await attempt(who, 'line', 'Twice', { field: 'twice', formula: 'invoice.days * 2' }, line.id);
    expect(tried.example).toMatchObject({ result: '6', used: { 'invoice.days': '3' } });
    await calculate(who, 'line', 'Twice', { field: 'twice', formula: 'invoice.days * 2' });
    await workThrough();
    expect((await get(who, 'line', line.id)).values['twice']).toBe('6');
    await calculate(who, 'invoice', 'Days', { field: 'days', formula: '4 * 2', round: false }).catch(() => undefined);
    await workThrough();
    expect((await get(who, 'line', line.id)).values['twice']).toBe('16');
  });
});

describe('two totals of one record', () => {
  it('keep apart when both call their sum by the same name', async () => {
    const who = await shop();
    await calculate(who, 'invoice', 'Pieces', {
      field: 'pieces',
      formula: 'lines',
      sums: { lines: { measure: 'sum', object: 'custom.line', via: 'invoice', field: 'qty' } },
    });
    await workThrough();
    const inv = await create(who, 'invoice', { name: 'INV-1' });
    await create(who, 'line', { name: 'Chairs', invoice: inv.id, qty: 3, price: KES('250') });
    await create(who, 'line', { name: 'Tables', invoice: inv.id, qty: 2, price: KES('1000') });
    expect((await get(who, 'invoice', inv.id)).values).toMatchObject({ total: KES('2750'), pieces: '5' });
  });
});

describe('empty fields and rounding', () => {
  it('leaves the result empty, or counts an empty field as 0', async () => {
    const who = await shop(false);
    await calculate(who, 'line', 'Twice', { field: 'twice', formula: 'qty * 2' });
    await calculate(who, 'line', 'Thrice', { field: 'thrice', formula: 'qty * 3', empty: 'zero' });
    await calculate(who, 'line', 'Third', { field: 'third', formula: 'price / 3' });
    const line = await create(who, 'line', { name: 'a', price: KES('100') });
    expect(line.values['twice'] ?? null).toBeNull();
    expect(Number(line.values['thrice'])).toBe(0);
    expect(line.values['third']).toEqual(KES('33.33'));
  });
});

describe('a date that is not known yet', () => {
  it('leaves the result empty and never stops the record from being saved', async () => {
    const who = await shop();
    await apply(who, field('invoice', 'due', 'date', 'Due'), field('invoice', 'paidOn', 'date', 'Paid on'));
    await calculate(who, 'invoice', 'Days late', {
      field: 'daysLate',
      formula: 'IF(paidOn > due, DAYS(due, paidOn), 0)',
      empty: 'zero',
      round: false,
    });
    const inv = await create(who, 'invoice', { name: 'INV-1', due: '2027-03-01' });
    expect(inv.values['daysLate'] ?? null).toBeNull();
    expect((await update(who, 'invoice', inv.id, { paidOn: '2027-03-04' })).values['daysLate']).toBe('3');
  });
});

describe('trying a calculation', () => {
  it('shows the result for a real record and the values it used, and saves nothing', async () => {
    const who = await shop(false);
    const invoice = await create(who, 'invoice', { name: 'I-1' });
    const line = await create(who, 'line', { name: 'a', invoice: invoice.id, qty: 3, price: KES('10') });
    const before = await version(who);
    const tried = await attempt(who, 'line', 'Total', LINE_TOTAL, line.id);
    expect(tried).toMatchObject({ problems: [], type: 'money', field: { key: 'total', type: 'money' }, example: { result: KES('30') } });
    expect(Object.keys(tried.example?.used ?? {}).sort()).toEqual(['price', 'qty']);
    const counted: Draft = { field: 'n', formula: 'n0', sums: { n0: { measure: 'count', object: 'custom.line', via: 'invoice' } } };
    expect((await attempt(who, 'invoice', 'Lines', counted, invoice.id)).example?.result).toBeDefined();
    expect(await version(who)).toBe(before);
    expect((await get(who, 'line', line.id)).values).not.toHaveProperty('total');
  });

  it('explains what is wrong, and where', async () => {
    const who = await shop();
    const said = async (draft: Draft, of = 'line', label = 'X') => (await attempt(who, of, label, draft)).problems;
    expect(await said({ field: 'x', formula: 'qty * prise' })).toEqual([
      { message: 'There is no field called “prise”. Did you mean price (Price)?', instead: 'price', start: 6, end: 11 },
    ]);
    expect((await said({ field: 'x', formula: 'price + 5' }))[0]?.message).toBe('An amount of money cannot be added to a number');
    expect((await said({ field: 'x', formula: 'ROUND(price, 2)' }))[0]).toMatchObject({ instead: '0.01', start: 13, end: 14 });
    expect((await said({ field: 'total', formula: 'qty * 2' }))[0]?.message).toBe(
      '“Total” cannot hold this kind of result. Make a new field for it',
    );
    const wrongLink: Draft = { field: 'x', formula: 's', sums: { s: { measure: 'count', object: 'custom.payment', via: 'customer' } } };
    expect((await said(wrongLink)).map((x) => x.message)).toContain('s adds up records that do not link to this one');
    expect((await said({ field: 'total', formula: 'total * 2' }))[0]?.message).toBe('A calculation cannot use its own result');
  });

  it('says why the example has no result', async () => {
    const who = await shop(false);
    const line = await create(who, 'line', { name: 'a', qty: 0, price: KES('10') });
    expect((await attempt(who, 'line', 'Each', { field: 'each', formula: 'price / qty' }, line.id)).example).toEqual({
      problem: 'This record divides by zero',
    });
  });

  it('refuses a circle by name, in the editor and in the change pipeline', async () => {
    const who = await shop(false);
    await calculate(who, 'line', 'Net', { field: 'net', formula: 'qty * 2' });
    await calculate(who, 'line', 'Gross', { field: 'gross', formula: 'net * 2' });
    const back: Draft = { field: 'net', formula: 'gross / 2' };
    expect((await attempt(who, 'line', 'Net', back)).problems.map((x) => x.message)).toEqual([
      expect.stringMatching(/^This goes round in a circle: (Net needs Gross needs Net|Gross needs Net needs Gross)$/),
    ]);
    const resolved = await attempt(who, 'line', 'Net', { field: 'net', formula: 'qty * 2' });
    const elements = [
      { id: 'gross', kind: 'input', name: 'gross', type: 'number' },
      { id: 'net', kind: 'value', name: 'net', formula: 'gross / 2' },
    ];
    const e = await failure(apply(who, define(resolved.model?.id ?? '', 'model', { ...resolved.model?.props, elements })));
    expect(JSON.stringify([e.message, e.details])).toContain('goes round in a circle');
  });

  it('is for people who may change the workspace', async () => {
    const who = await shop(false);
    const staff = await member(who, 'member');
    expect((await failure(attempt(staff, 'line', 'Total', LINE_TOTAL))).code).toBe('FORBIDDEN');
    const elsewhere = await shop(false);
    const theirs = await create(elsewhere, 'line', { name: 'secret', qty: 1, price: KES('1') });
    expect((await failure(attempt(who, 'line', 'Total', LINE_TOTAL, theirs.id))).code).toBe('NOT_FOUND');
  });
});

describe('existing records', () => {
  it('are worked out in batches that go on after a stop, without events', async () => {
    const who = await shop(false);
    const invoice = await create(who, 'invoice', { name: 'I-1' });
    for (let i = 0; i < 60; i += 1) await create(who, 'line', { name: String(i), invoice: invoice.id, qty: i, price: KES('1') });
    await calculate(who, 'invoice', 'Total', { ...INVOICE_TOTAL, sums: { lines: { ...linesOf, field: 'price' } } });
    await workThrough();
    await calculate(who, 'line', 'Total', LINE_TOTAL);
    const events = async (): Promise<number> =>
      Number((await t.owner.query<{ n: number }>('select count(*)::int as n from ew.outbox where tenant_id = $1', [who.ws])).rows[0]?.n);
    const before = await events();
    expect(await p.recalculations.runNext()).toBe(true);
    expect(await status(who)).toContainEqual({ object: 'custom.line', done: 50, total: 60, running: true, failed: 0, error: null });
    await workThrough();
    expect(await status(who)).toContainEqual({ object: 'custom.line', done: 60, total: 60, running: false, failed: 0, error: null });
    const listed = await run<{ records: RecordJson[] }>(who, 'records.list', { object: 'custom.line', limit: 100 });
    expect(listed.records.every((r) => Number((r.values['total'] as { amount: string }).amount) === Number(r.values['qty']))).toBe(true);
    expect(await events()).toBe(before);
  });

  it('bring along the records that sum them, and keep what a locked one says', async () => {
    const who = await shop();
    const customer = await create(who, 'customer', { name: 'Achieng' });
    const open = await create(who, 'invoice', { name: 'Open', customer: customer.id });
    const closed = await create(who, 'invoice', { name: 'Closed', customer: customer.id });
    for (const i of [open, closed]) await create(who, 'line', { name: 'x', invoice: i.id, qty: 1, price: KES('100') });
    await move(who, 'invoice', open.id, 'send');
    await move(who, 'invoice', closed.id, 'send');
    await move(who, 'invoice', closed.id, 'close');
    await calculate(who, 'line', 'Total', { field: 'total', formula: 'qty * price * 2' });
    await workThrough();
    const total = async (id: string) => (await get(who, 'invoice', id)).values['total'];
    expect([await total(open.id), await total(closed.id)]).toEqual([KES('200'), KES('100')]);
    expect((await get(who, 'customer', customer.id)).values['balance']).toEqual(KES('200'));
    // A new field has nothing to keep, so the locked one gets it too.
    await calculate(who, 'invoice', 'Lines', {
      field: 'lineCount',
      formula: 'n',
      sums: { n: { measure: 'count', object: 'custom.line', via: 'invoice' } },
    });
    await workThrough();
    expect(Number((await get(who, 'invoice', closed.id)).values['lineCount'])).toBe(1);
  });

  it('are filled where a field starts being copied and is empty, and what they add up to follows', async () => {
    const who = await shop();
    await apply(
      who,
      object('item', 'Item', 'Items'),
      field('item', 'name', 'text', 'Name', { required: true }),
      field('item', 'price', 'money', 'Price'),
      field('line', 'item', 'relation', 'Item', { target: 'custom.item' }),
    );
    const item = await create(who, 'item', { name: 'Hair', price: KES('30') });
    const invoice = await create(who, 'invoice', { name: 'I-1' });
    const line = (values: Props) => create(who, 'line', { name: 'x', invoice: invoice.id, qty: 2, ...values });
    const [empty, typed, loose] = [await line({ item: item.id }), await line({ item: item.id, price: KES('5') }), await line({})];
    await apply(who, field('line', 'price', 'money', 'Price', { fillFrom: 'item.price' }));
    await workThrough();
    const values = async (r: RecordJson) => (await get(who, 'line', r.id)).values;
    expect(await values(empty)).toMatchObject({ price: KES('30'), total: KES('60') });
    expect(await values(typed)).toMatchObject({ price: KES('5'), total: KES('10') });
    expect((await values(loose))['price'] ?? null).toBeNull();
    expect((await get(who, 'invoice', invoice.id)).values['total']).toEqual(KES('70'));
  });

  it('that cannot be worked out are counted, with the reason, and the others go on', async () => {
    const who = await shop(false);
    await create(who, 'line', { name: 'bad', qty: 0, price: KES('10') });
    const good = await create(who, 'line', { name: 'good', qty: 4, price: KES('10') });
    await calculate(who, 'line', 'Each', { field: 'each', formula: 'price / qty' });
    await workThrough();
    expect((await get(who, 'line', good.id)).values['each']).toEqual(KES('2.5'));
    expect(await status(who)).toContainEqual(
      expect.objectContaining({
        object: 'custom.line',
        done: 2,
        failed: 1,
        running: false,
        error: expect.stringMatching(/zero/) as string,
      }),
    );
  });

  it('of other workspaces are out of reach', async () => {
    const [mine, theirs] = [await shop(), await shop(false)];
    expect((await status(mine)).length).toBeGreaterThan(0);
    expect(await status(theirs)).toEqual([]);
    const seen = await t.db.tx(theirs.ws, (q) => q.selectFrom('ew.recalculations').select('tenant_id').execute());
    expect(seen).toEqual([]);
    await t.db.tx(theirs.ws, (q) => q.updateTable('ew.recalculations').set({ done: 999 }).execute());
    expect((await status(mine)).some((s) => s.done === 999)).toBe(false);
  });
});

describe('changing one', () => {
  it('can be rolled back, leaving the values', async () => {
    const who = await shop(false);
    const before = await version(who);
    await calculate(who, 'line', 'Total', LINE_TOTAL);
    const line = await create(who, 'line', { name: 'a', qty: 2, price: KES('10') });
    await calculate(who, 'line', 'Total', { field: 'total', formula: 'qty * price * 2' });
    await workThrough();
    expect((await get(who, 'line', line.id)).values['total']).toEqual(KES('40'));
    await run(who, 'metadata.rollback', { toVersion: before + 1, expectedVersion: await version(who) });
    await workThrough();
    expect((await get(who, 'line', line.id)).values['total']).toEqual(KES('20'));
    expect((await create(who, 'line', { name: 'b', qty: 5, price: KES('10') })).values['total']).toEqual(KES('50'));
  });

  it('keeps a field that a formula uses from being removed', async () => {
    const who = await shop();
    const e = await failure(apply(who, { op: 'removeEntry', id: 'field:custom.line.price' }));
    expect(JSON.stringify([e.message, e.details])).toMatch(/price/);
  });
});
