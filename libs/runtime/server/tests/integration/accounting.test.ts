/**
 * The accounting module end to end (docs/specs/accounting.md, acceptance tests of phase A), installed
 * from the registry like any module. Real Postgres, OpenFGA and logic engine.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext } from '@ew/platform/commands';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '../../src';

const PASS = 'a long and memorable passphrase';
const NS = 'accounting';
const clock = new FixedClock(new Date('2026-12-24T08:00:00Z'));
let t: TestDatabase;
let p: Platform;
let tenant: string;
let owner: string;
let member: string;
let viewer: string;

interface Rec {
  id: string;
  version: number;
  values: Record<string, unknown>;
}
const kes = (amount: string) => ({ amount, currency: 'KES' });
const ctxOf = (id: string): CommandContext => {
  const actor: Actor = { type: 'user', id };
  return { tenantId: tenant, actor, access: p.access.for(tenant, actor) };
};
const run = <T = unknown>(command: string, input: unknown, as = owner): Promise<T> =>
  p.bus.execute(ctxOf(as), command, input) as Promise<T>;
const create = (object: string, values: Record<string, unknown>, as = owner) =>
  run<Rec>('records.create', { object: `${NS}.${object}`, values }, as);
const get = (object: string, id: string) => run<Rec>('records.get', { object: `${NS}.${object}`, id });
const list = async (object: string, filter: unknown[] = []) =>
  (await run<{ records: Rec[] }>('records.list', { object: `${NS}.${object}`, filter, limit: 500 })).records;
async function failure(x: Promise<unknown>): Promise<{ code?: string; message?: string; details?: unknown }> {
  try {
    await x;
    return {};
  } catch (e) {
    return e as { code?: string; message?: string; details?: unknown };
  }
}
async function startAndFinish(workflow: string, recordId?: string, as = owner): Promise<{ status: string; error?: unknown }> {
  const { runId } = await run<{ runId: string }>('workflows.start', { workflow, ...(recordId !== undefined ? { recordId } : {}) }, as);
  await p.workflows.tick();
  return run('workflows.run', { runId }, as);
}

/** A statement report's result: its statement dataset, with the comparison period. */
interface StatementRun {
  rows: {
    id: string;
    label: string;
    cells: Record<string, string | null>;
    lines: { label: string; cells: Record<string, string | null>; record?: { id: string } }[];
  }[];
  currency: string;
  previous?: { from?: string; to: string };
}
async function statementOf(input: unknown, as = owner): Promise<StatementRun> {
  const r = await run<{ datasets: Record<string, Record<string, unknown>>; previous?: unknown }>('reports.run', input, as);
  return { ...r.datasets['statement'], previous: r.previous } as unknown as StatementRun;
}

let accounts: Map<string, Rec>;
let general: Rec;
const account = (code: string): string => {
  const a = accounts.get(code);
  if (!a) throw new Error(`no account ${code}`);
  return a.id;
};
async function draft(
  lines: { account: string; debit?: string; credit?: string; currency?: string; rate?: string }[],
  date = '2026-12-20',
  as = owner,
) {
  const e = await create('entry', { date, journal: general.id, memo: 'Test' }, as);
  for (const l of lines)
    await create(
      'line',
      {
        entry: e.id,
        account: account(l.account),
        ...(l.debit !== undefined ? { debitAmount: { amount: l.debit, currency: l.currency ?? 'KES' } } : {}),
        ...(l.credit !== undefined ? { creditAmount: { amount: l.credit, currency: l.currency ?? 'KES' } } : {}),
        ...(l.rate !== undefined ? { rate: l.rate } : {}),
      },
      as,
    );
  return get('entry', e.id);
}
const post = (e: Rec, as = owner) =>
  run<Rec>('records.transition', { object: `${NS}.entry`, id: e.id, version: e.version, event: 'post' }, as);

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
      storeName: `ew-acct-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
  });
  const s = await p.identity.signUp({ email: 'owner@books.test', password: PASS, displayName: 'Owner', workspaceName: 'Books' });
  tenant = s.tenantId;
  owner = s.session.user.id;
  await p.access.flush();
  // A Kenyan company: amounts are kept in KES (ADR 0026).
  await run('workspace.update', { locale: { baseCurrency: 'KES' } });
  await run('metadata.apply', {
    expectedVersion: 0,
    changeSet: { title: 'Install Accounting', source: 'user', ops: [{ op: 'installModule', module: 'accounting', version: '0.7.0' }] },
  }).catch((e: unknown) => {
    const issues = (e as { details?: { report?: { issues?: { severity: string }[] } } }).details?.report?.issues ?? [];
    throw new Error(JSON.stringify(issues.filter((x) => x.severity === 'error')), { cause: e });
  });
  for (const [email, role] of [
    ['member@books.test', 'member'],
    ['viewer@books.test', 'viewer'],
  ] as const) {
    const inv = await run<{ token: string }>('members.invite', { email, role });
    const u = await p.identity.signUp({ email, password: PASS, displayName: role, workspaceName: 'X' });
    await p.identity.acceptInvitation(inv.token, u.session.user);
    if (role === 'member') member = u.session.user.id;
    else viewer = u.session.user.id;
  }
  await p.access.flush();
}, 180_000);

afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('accounting', () => {
  it('sets up a starter chart and journals once, as the workspace’s own records', async () => {
    const first = await startAndFinish(`workflow:${NS}.setup`);
    expect(first.error).toBeUndefined();
    expect(first.status).toBe('completed');
    const chart = await list('account');
    expect(chart.length).toBe(44);
    accounts = new Map(chart.map((r) => [String(r.values['code']), r]));
    expect(accounts.get('1100')?.values).toMatchObject({ type: 'asset', group: 'receivable', role: 'receivable', normalBalance: 'debit' });
    expect(accounts.get('4000')?.values).toMatchObject({ type: 'income', normalBalance: 'credit' });
    const journals = await list('journal');
    expect(journals.map((j) => j.values['code']).sort()).toEqual(['BNK', 'CSH', 'GJ', 'PJ', 'SJ']);
    const found = journals.find((j) => j.values['code'] === 'GJ');
    if (!found) throw new Error('no general journal');
    general = found;
    // A second run changes nothing.
    expect((await startAndFinish(`workflow:${NS}.setup`)).status).toBe('completed');
    expect((await list('account')).length).toBe(44);
  });

  it('refuses an account whose group belongs to another type', async () => {
    const r = await failure(create('account', { code: '9999', name: 'Odd', type: 'asset', group: 'payable' }));
    expect(r.code).toBe('VALIDATION_FAILED');
    expect(r.message).toContain('report group must belong to the account type');
  });

  it('posts a balanced draft and numbers it per journal and year without gaps', async () => {
    const a = await draft([
      { account: '6100', debit: '45000' },
      { account: '1010', credit: '45000' },
    ]);
    expect(a.values).toMatchObject({
      totalDebit: kes('45000'),
      totalCredit: kes('45000'),
      difference: kes('0'),
      lineCount: '2',
      journalCode: 'GJ',
    });
    expect(a.values['number'] ?? null).toBeNull();
    const posted = await post(a);
    expect(posted.values).toMatchObject({ status: 'posted', number: 'GJ-2026-0001' });
    // A draft deleted in between takes no number.
    const gone = await draft([
      { account: '6200', debit: '100' },
      { account: '1000', credit: '100' },
    ]);
    await run('records.delete', { object: `${NS}.entry`, id: gone.id, version: gone.version });
    const b = await draft([
      { account: '6200', debit: '3200' },
      { account: '1000', credit: '3200' },
    ]);
    expect((await post(b)).values['number']).toBe('GJ-2026-0002');
    // Another year counts from one again.
    const c = await draft(
      [
        { account: '6200', debit: '50' },
        { account: '1000', credit: '50' },
      ],
      '2027-01-03',
    );
    expect((await post(c)).values['number']).toBe('GJ-2027-0001');
  });

  it('refuses to post an unbalanced, one-line, empty or closed-period entry, saying why', async () => {
    const unbalanced = await draft([
      { account: '6100', debit: '100' },
      { account: '1010', credit: '90' },
    ]);
    expect(unbalanced.values['difference']).toEqual(kes('10'));
    expect((await failure(post(unbalanced))).message).toContain('Debits and credits must be equal');
    const single = await draft([{ account: '6100', debit: '100' }]);
    expect((await failure(post(single))).message).toContain('at least two lines');
    const empty = await draft([]);
    expect((await failure(post(empty))).message).toContain('no amounts');

    const period = await create('period', { name: 'November 2026', start: '2026-11-01', end: '2026-11-30' });
    await run('records.transition', { object: `${NS}.period`, id: period.id, version: period.version, event: 'close' });
    const late = await draft(
      [
        { account: '6100', debit: '100' },
        { account: '1010', credit: '100' },
      ],
      '2026-11-15',
    );
    expect((await failure(post(late))).message).toContain('closed period');
    expect((await failure(create('period', { name: 'Overlap', start: '2026-11-20', end: '2026-12-05' }))).message).toContain(
      'cannot overlap',
    );
  });

  it('refuses lines with both sides, negative amounts, a foreign amount without a rate, or a group account', async () => {
    const e = await create('entry', { date: '2026-12-20', journal: general.id });
    const line = (values: Record<string, unknown>) => failure(create('line', { entry: e.id, account: account('6100'), ...values }));
    expect((await line({ debitAmount: kes('1'), creditAmount: kes('1') })).message).toContain('not both');
    expect((await line({ debitAmount: kes('-5') })).message).toContain('more than zero');
    expect((await line({ debitAmount: { amount: '10', currency: 'USD' } })).message).toContain('exchange rate');
    const group = await create('account', { code: '6001', name: 'Overheads', type: 'expense', group: 'operatingExpense', postable: false });
    expect((await failure(create('line', { entry: e.id, account: group.id, debitAmount: kes('1') }))).message).toContain(
      'open ledger account',
    );
  });

  it('converts foreign amounts to the company currency at the line’s rate', async () => {
    const e = await draft([
      { account: '1010', debit: '100', currency: 'USD', rate: '129.35' },
      { account: '4000', credit: '12935' },
    ]);
    expect(e.values).toMatchObject({ totalDebit: kes('12935'), totalCredit: kes('12935'), difference: kes('0') });
    expect((await post(e)).values['status']).toBe('posted');
  });

  it('keeps a posted entry and its lines as they are: no edits, no new lines, no deletes', async () => {
    const e = await post(
      await draft([
        { account: '6300', debit: '2500' },
        { account: '1020', credit: '2500' },
      ]),
    );
    const [l] = await list('line', [{ field: 'entry', op: 'eq', value: e.id }]);
    if (!l) throw new Error('no line');
    expect(
      (await failure(run('records.update', { object: `${NS}.entry`, id: e.id, version: e.version, values: { memo: 'Changed' } }))).code,
    ).toBe('CONFLICT');
    expect((await failure(run('records.delete', { object: `${NS}.entry`, id: e.id, version: e.version }))).code).toBe('CONFLICT');
    expect(
      (await failure(run('records.update', { object: `${NS}.line`, id: l.id, version: l.version, values: { description: 'x' } }))).message,
    ).toContain('posted');
    expect((await failure(run('records.delete', { object: `${NS}.line`, id: l.id, version: l.version }))).code).toBe('CONFLICT');
    expect((await failure(create('line', { entry: e.id, account: account('6300'), debitAmount: kes('1') }))).code).toBe('CONFLICT');
    // Notes stay editable, and the screens are told what is locked.
    const noted = await run<Rec>('records.update', {
      object: `${NS}.entry`,
      id: e.id,
      version: e.version,
      values: { notes: 'Paid by M-Pesa' },
    });
    expect(noted.values['notes']).toBe('Paid by M-Pesa');
    expect(await run('records.access', { object: `${NS}.entry`, id: e.id })).toEqual({
      update: false,
      delete: false,
      move: true,
      locked: { reason: 'This journal entry is posted', editable: ['notes'] },
    });
    expect(await run('records.access', { object: `${NS}.line`, id: l.id })).toMatchObject({
      update: false,
      locked: { reason: 'Its journal entry is posted' },
    });
    // Its number cannot be typed over.
    expect(
      (await failure(run('records.update', { object: `${NS}.entry`, id: e.id, version: noted.version, values: { number: 'X-1' } }))).code,
    ).toBe('VALIDATION_FAILED');
  });

  it('reverses a posted entry with a posted mirror and marks the original reversed; the pair nets to zero', async () => {
    const e = await post(
      await draft([
        { account: '6400', debit: '1800' },
        { account: '1000', credit: '1800' },
      ]),
    );
    // Marking it reversed by hand, without the mirror, is refused.
    expect(
      (await failure(run('records.transition', { object: `${NS}.entry`, id: e.id, version: e.version, event: 'reverse' }))).message,
    ).toContain('Use Reverse entry');
    const r = await startAndFinish(`workflow:${NS}.reverse`, e.id);
    expect(r.error).toBeUndefined();
    expect(r.status).toBe('completed');
    expect((await get('entry', e.id)).values['status']).toBe('reversed');
    const [mirror] = await list('entry', [{ field: 'reversalOf', op: 'eq', value: e.id }]);
    expect(mirror?.values).toMatchObject({
      status: 'posted',
      date: '2026-12-24',
      totalDebit: kes('1800'),
      reference: `Reversal of ${String(e.values['number'])}`,
    });
    const lines = await list('line', [{ field: 'entry', op: 'eq', value: mirror?.id }]);
    const fuel = lines.find((x) => x.values['account'] === account('6400'));
    expect(fuel?.values).toMatchObject({ credit: kes('1800') });
    expect(fuel?.values['debit'] ?? null).toBeNull();
  });

  it('lets members draft but only accountants post; viewers only read', async () => {
    const e = await draft(
      [
        { account: '6600', debit: '700' },
        { account: '1000', credit: '700' },
      ],
      '2026-12-21',
      member,
    );
    expect((await failure(post(e, member))).code).toBe('FORBIDDEN');
    expect((await failure(create('entry', { date: '2026-12-21', journal: general.id }, viewer))).code).toBe('FORBIDDEN');
    // An accountant role, defined by the workspace, may post.
    await run('roles.define', {
      role: {
        key: 'accountant',
        label: 'Accountant',
        grants: { capabilities: [], objects: { '*': { read: 'all', create: true, update: 'all', delete: 'own' } } },
      },
    });
    await run('members.setRole', { userId: member, role: 'accountant' });
    await p.access.flush();
    expect((await post(e, member)).values['status']).toBe('posted');
  });

  it('reports a trial balance, profit and loss and balance sheet from posted lines only', async () => {
    interface Row {
      id: string;
      label: string;
      cells: Record<string, string | null>;
      lines: { label: string; cells: Record<string, string | null>; record?: { id: string } }[];
    }
    const report = (id: string, to: string, from?: string, as = owner) =>
      statementOf({ report: `report:${NS}.${id}`, to, ...(from !== undefined ? { from } : {}) }, as);
    const row = (rows: Row[], id: string) => rows.find((r) => r.id === id);

    const tb = await report('trialBalance', '2026-12-31');
    expect(tb.currency).toBe('KES');
    const total = row(tb.rows, 'total');
    expect(total?.cells['debit']).toBe(total?.cells['credit']);
    // Drafts and the unbalanced entry are not in it; the reversed fuel entry nets to nothing.
    const labels = row(tb.rows, 'accounts')?.lines.map((l) => l.label) ?? [];
    expect(labels).toContain('6100 Rent');
    expect(labels).not.toContain('6400 Transport and fuel');
    expect(row(tb.rows, 'accounts')?.lines.find((l) => l.label === '6100 Rent')?.cells).toEqual({ debit: '45000.00', credit: null });

    const pnl = await report('profitAndLoss', '2026-12-31', '2026-12-01');
    expect(pnl.previous).toEqual({ from: '2026-10-31', to: '2026-11-30' });
    expect(row(pnl.rows, 'revenue')?.cells['current']).toBe('12935');
    expect(row(pnl.rows, 'operatingExpenses')?.lines.map((l) => [l.label, l.cells['current']])).toEqual([
      ['6100 Rent', '45000.00'],
      ['6200 Utilities', '3200.00'],
      ['6300 Telephone and internet', '2500.00'],
      ['6600 Office supplies', '700.00'],
    ]);
    expect(row(pnl.rows, 'netProfit')?.cells).toEqual({ current: '-38465', previous: null });
    // January's entry belongs to the next period.
    expect(row((await report('profitAndLoss', '2027-01-31', '2027-01-01')).rows, 'netProfit')?.cells['current']).toBe('-50');

    const bs = await report('balanceSheet', '2026-12-31');
    expect(row(bs.rows, 'totalAssets')?.cells['current']).toBe(row(bs.rows, 'liabilitiesAndEquity')?.cells['current']);
    expect(row(bs.rows, 'earnings')?.cells['current']).toBe('-38465');
    // A line opens its account.
    const rent = row(tb.rows, 'accounts')?.lines.find((l) => l.label === '6100 Rent');
    expect(rent?.record?.id).toBe(account('6100'));

    // A viewer reads the same figures; a report that is not there is refused.
    expect(row((await report('trialBalance', '2026-12-31', undefined, viewer)).rows, 'total')?.cells).toEqual(total?.cells);
    expect((await failure(run('reports.run', { report: 'report:accounting.nope', to: '2026-12-31' }))).code).toBe('NOT_FOUND');
    expect((await failure(report('profitAndLoss', '2026-12-31'))).message).toContain('first day');
  });

  describe('receivables and payables', () => {
    let customer: Rec;
    let supplier: Rec;
    let invoice: Rec;
    let bill: Rec;
    const code = async (c: string) => (await list('taxCode', [{ field: 'code', op: 'eq', value: c }]))[0]?.id ?? '';
    const issue = (doc: Rec) => startAndFinish(`workflow:${NS}.invoice.open`, doc.id);
    const entryOf = async (link: string, id: string) =>
      (await list('entry', [{ field: link, op: 'eq', value: id }])).find((e) => e.values['status'] !== 'draft');
    const linesOf = async (entryId: string) =>
      Object.fromEntries(
        (await list('line', [{ field: 'entry', op: 'eq', value: entryId }])).map((l) => [
          [...accounts.entries()].find(([, a]) => a.id === l.values['account'])?.[0] ?? '?',
          [
            (l.values['debit'] as { amount: string } | null)?.amount ?? null,
            (l.values['credit'] as { amount: string } | null)?.amount ?? null,
          ],
        ]),
      );

    it('starts with tax codes from setup, and gives due dates from terms', async () => {
      const codes = await list('taxCode');
      expect(codes.map((c) => [c.values['code'], c.values['rate'], c.values['use']]).sort()).toEqual([
        ['P16', '0.16', 'purchases'],
        ['S0', '0', 'sales'],
        ['S16', '0.16', 'sales'],
      ]);
      expect(codes.find((c) => c.values['code'] === 'S16')?.values['account']).toBe(account('2200'));
      customer = await create('contact', { name: 'Mama Mboga Ltd', isCustomer: true, termsDays: 14 });
      supplier = await create('contact', { name: 'Ledger Advisors', isCustomer: false, isSupplier: true });
      invoice = await create('invoice', { customer: customer.id, date: '2026-12-01', reference: 'PO-77' });
      expect(invoice.values['dueDate']).toBe('2026-12-15');
    });

    it('calculates lines and totals, and issues an invoice by posting one balanced entry', async () => {
      await create('invoiceLine', {
        invoice: invoice.id,
        description: 'Crates',
        account: account('4000'),
        quantity: '2',
        unitPrice: kes('1500'),
        taxCode: await code('S16'),
      });
      await create('invoiceLine', {
        invoice: invoice.id,
        description: 'Delivery',
        account: account('4100'),
        quantity: '1',
        unitPrice: kes('10000'),
        taxCode: await code('S0'),
      });
      invoice = await get('invoice', invoice.id);
      expect(invoice.values).toMatchObject({
        subtotal: kes('13000'),
        tax: kes('480'),
        total: kes('13480'),
        balance: kes('13480'),
        lineCount: '2',
      });
      // Issuing by hand, without its entry, is refused.
      expect(
        (await failure(run('records.transition', { object: `${NS}.invoice`, id: invoice.id, version: invoice.version, event: 'issue' })))
          .message,
      ).toContain('Use Issue invoice');
      const r = await issue(invoice);
      expect(r.error).toBeUndefined();
      invoice = await get('invoice', invoice.id);
      expect(invoice.values).toMatchObject({ status: 'issued', number: 'INV-2026-0001' });
      const entry = await entryOf('invoice', invoice.id);
      expect(entry?.values).toMatchObject({ status: 'posted', totalDebit: kes('13480'), totalCredit: kes('13480') });
      expect(await linesOf(entry?.id ?? '')).toEqual({
        '1100': ['13480', null],
        '4000': [null, '3000'],
        '2200': [null, '480'],
        '4100': [null, '10000'],
      });
      // Issued means fixed; running Issue again posts nothing more.
      expect(
        (await failure(create('invoiceLine', { invoice: invoice.id, description: 'More', account: account('4000'), unitPrice: kes('1') })))
          .code,
      ).toBe('CONFLICT');
      expect((await issue(invoice)).status).toBe('failed');
      expect((await list('entry', [{ field: 'invoice', op: 'eq', value: invoice.id }])).length).toBe(1);
    });

    it('approves a bill by posting the mirror entry', async () => {
      bill = await create('bill', { supplier: supplier.id, date: '2026-12-03' });
      expect(bill.values['dueDate']).toBe('2027-01-02');
      await create('billLine', {
        bill: bill.id,
        description: 'Audit',
        account: account('6800'),
        quantity: '1',
        unitPrice: kes('5000'),
        taxCode: await code('P16'),
      });
      expect((await startAndFinish(`workflow:${NS}.bill.open`, bill.id)).error).toBeUndefined();
      bill = await get('bill', bill.id);
      expect(bill.values).toMatchObject({ status: 'approved', number: 'BILL-2026-0001', total: kes('5800') });
      expect(await linesOf((await entryOf('bill', bill.id))?.id ?? '')).toEqual({
        '6800': ['5000', null],
        '1400': ['800', null],
        '2000': [null, '5800'],
      });
    });

    it('takes payments against invoices: allocations are checked, posting settles what is fully paid', async () => {
      const pay = await create('payment', {
        direction: 'received',
        contact: customer.id,
        date: '2026-12-20',
        amount: kes('10000'),
        account: account('1010'),
        reference: 'MPESA QX1',
      });
      expect((await failure(create('allocation', { payment: pay.id, invoice: invoice.id, amount: kes('20000') }))).message).toContain(
        'more than is left',
      );
      expect((await failure(create('allocation', { payment: pay.id, bill: bill.id, amount: kes('100') }))).message).toContain(
        'received pays invoices',
      );
      await create('allocation', { payment: pay.id, invoice: invoice.id, amount: kes('10000') });
      // A draft payment does not count yet.
      expect((await get('invoice', invoice.id)).values['balance']).toEqual(kes('13480'));
      expect((await startAndFinish(`workflow:${NS}.payment.post`, pay.id)).error).toBeUndefined();
      expect((await get('payment', pay.id)).values).toMatchObject({
        status: 'posted',
        number: 'PAY-2026-0001',
        allocated: kes('10000'),
        unallocated: kes('0'),
      });
      expect((await get('invoice', invoice.id)).values).toMatchObject({ status: 'issued', paid: kes('10000'), balance: kes('3480') });
      expect(await linesOf((await entryOf('payment', pay.id))?.id ?? '')).toEqual({ '1010': ['10000', null], '1100': [null, '10000'] });

      const rest = await create('payment', {
        direction: 'received',
        contact: customer.id,
        date: '2026-12-22',
        amount: kes('3480'),
        account: account('1020'),
      });
      await create('allocation', { payment: rest.id, invoice: invoice.id, amount: kes('3480') });
      expect((await startAndFinish(`workflow:${NS}.payment.post`, rest.id)).error).toBeUndefined();
      expect((await get('invoice', invoice.id)).values).toMatchObject({ status: 'paid', balance: kes('0') });
    });

    it('voids an unpaid invoice by reversing its entry, and refuses voiding a paid one', async () => {
      const second = await create('invoice', { customer: customer.id, date: '2026-12-10' });
      await create('invoiceLine', {
        invoice: second.id,
        description: 'Crates',
        account: account('4000'),
        quantity: '1',
        unitPrice: kes('2000'),
        taxCode: await code('S16'),
      });
      await issue(second);
      const r = await startAndFinish(`workflow:${NS}.invoice.void`, second.id);
      expect(r.error).toBeUndefined();
      expect((await get('invoice', second.id)).values['status']).toBe('voided');
      expect((await list('entry', [{ field: 'invoice', op: 'eq', value: second.id }]))[0]?.values['status']).toBe('reversed');
      expect((await startAndFinish(`workflow:${NS}.invoice.void`, invoice.id)).status).toBe('failed');
      expect((await get('invoice', invoice.id)).values['status']).toBe('paid');
    });

    it('ages open invoices by days past due, and receivables match the ledger', async () => {
      const late = await create('invoice', { customer: customer.id, date: '2026-10-01', terms: 10 });
      await create('invoiceLine', {
        invoice: late.id,
        description: 'Old order',
        account: account('4000'),
        quantity: '1',
        unitPrice: kes('7000'),
        taxCode: await code('S0'),
      });
      await issue(late);
      const recent = await create('invoice', { customer: customer.id, date: '2026-12-20' });
      await create('invoiceLine', {
        invoice: recent.id,
        description: 'New order',
        account: account('4000'),
        quantity: '1',
        unitPrice: kes('1000'),
        taxCode: await code('S0'),
      });
      await issue(recent);
      const aged = await statementOf({
        report: `report:${NS}.invoiceAging`,
        to: '2026-12-31',
      });
      const bucket = (id: string) => aged.rows.find((x) => x.id === id)?.cells['balance'] ?? null;
      // Due 2026-10-11: 81 days past due on 2026-12-31. Due 2027-01-03: not yet due.
      expect([bucket('current'), bucket('days30'), bucket('days60'), bucket('days90'), bucket('over90'), bucket('total')]).toEqual([
        '1000.00',
        null,
        null,
        '7000.00',
        null,
        '8000',
      ]);
      expect(aged.rows.find((x) => x.id === 'days90')?.lines.map((l) => l.label)).toEqual(['Mama Mboga Ltd']);
      const tb = await statementOf({
        report: `report:${NS}.trialBalance`,
        to: '2026-12-31',
      });
      const total = tb.rows.find((x) => x.id === 'total')?.cells;
      expect(total?.['debit']).toBe(total?.['credit']);
      expect(tb.rows.find((x) => x.id === 'accounts')?.lines.find((l) => l.label === '1100 Accounts receivable')?.cells['debit']).toBe(
        '8000',
      );
    });
  });

  describe('bank reconciliation', () => {
    let statement: Rec;
    const lines = async () => list('statementLine', [{ field: 'statement', op: 'eq', value: statement.id }]);
    const reconcile = (st: Rec) =>
      run<Rec>('records.transition', { object: `${NS}.statement`, id: st.id, version: st.version, event: 'reconcile' });

    it('imports a statement’s lines from the bank’s rows, checking them first and saving all or none', async () => {
      statement = await create('statement', {
        name: 'Bank, 1 to 31 December',
        account: account('1010'),
        start: '2026-12-01',
        end: '2026-12-31',
        opening: kes('0'),
        closing: kes('22000'),
      });
      const rows = [
        { date: '20/12/2026', description: 'MPESA QX1 from Mama Mboga', reference: 'QX1', amount: '10,000.00' },
        { date: '05/12/2026', description: 'Rent December', amount: '(45,000.00)' },
        { date: '31/12/2026', description: 'Monthly charge', amount: '-1,500.00' },
        { date: '31/12/2026', description: 'Capital', amount: '58,500.00' },
      ];
      const opts = { object: `${NS}.statementLine`, values: { statement: statement.id }, dateFormat: 'DD/MM/YYYY', currency: 'KES' };
      // A bad row: nothing is saved, and the row is named.
      const bad = await run<{ ok: boolean; errors: { row: number; message: string }[] }>('records.import', {
        ...opts,
        rows: [...rows, { date: '32/12/2026', description: 'x', amount: '1' }],
      });
      expect(bad.ok).toBe(false);
      expect(bad.errors).toEqual([{ row: 5, message: 'Date: "32/12/2026" is not a date (DD/MM/YYYY)' }]);
      expect(await lines()).toEqual([]);
      expect(await run('records.import', { ...opts, rows, check: true })).toEqual({ ok: true, rows: 4, errors: [] });
      expect(await lines()).toEqual([]);
      expect(await run('records.import', { ...opts, rows })).toEqual({ ok: true, rows: 4, created: 4, errors: [] });
      statement = await get('statement', statement.id);
      expect(statement.values).toMatchObject({
        linesTotal: kes('22000'),
        expectedClosing: kes('22000'),
        difference: kes('0'),
        unmatched: '4',
        lineCount: '4',
      });
    });

    it('matches lines to posted bank lines by amount, once each', async () => {
      // The ledger has: the KES 10,000 payment received into 1010, and rent of 45,000 out of 1010 (phase A).
      const r = await startAndFinish(`workflow:${NS}.statement.match`, statement.id);
      expect(r.error).toBeUndefined();
      const byText = new Map((await lines()).map((l) => [l.values['description'], l]));
      expect(byText.get('MPESA QX1 from Mama Mboga')?.values['matchedLine']).toBeTruthy();
      expect(byText.get('Rent December')?.values['matchedLine']).toBeTruthy();
      expect(byText.get('Monthly charge')?.values['matchedLine'] ?? null).toBeNull();
      // The ledger line knows which statement line cleared it, though its entry is posted.
      const cleared = await get('line', String(byText.get('Rent December')?.values['matchedLine']));
      expect(cleared.values['statementLine']).toBe(byText.get('Rent December')?.id);
      // Not reconciled while lines are open.
      expect((await failure(reconcile(await get('statement', statement.id)))).message).toContain('not matched to the ledger yet');
    });

    it('posts a bank charge from its line and matches it; refuses one without an account', async () => {
      const charge = (await lines()).find((l) => l.values['description'] === 'Monthly charge');
      if (!charge) throw new Error('no charge');
      expect((await startAndFinish(`workflow:${NS}.statementLine.post`, charge.id)).status).toBe('failed');
      const withAccount = await run<Rec>('records.update', {
        object: `${NS}.statementLine`,
        id: charge.id,
        version: charge.version,
        values: { account: account('6900') },
      });
      const r = await startAndFinish(`workflow:${NS}.statementLine.post`, withAccount.id);
      expect(r.error).toBeUndefined();
      const matched = await get('statementLine', charge.id);
      const ledger = await get('line', String(matched.values['matchedLine']));
      expect(ledger.values).toMatchObject({ account: account('1010'), credit: kes('1500'), statementLine: charge.id });
    });

    it('reconciles when the lines add up and all are matched, then keeps the statement as it is', async () => {
      const capital = (await lines()).find((l) => l.values['description'] === 'Capital');
      if (!capital) throw new Error('no capital line');
      // Matching a line to a ledger line of another amount is refused.
      const fee = (await list('line', [{ field: 'account', op: 'eq', value: account('1010') }])).find(
        (l) => (l.values['credit'] as { amount?: string } | null)?.amount === '1500',
      );
      expect(
        (
          await failure(
            run('records.update', {
              object: `${NS}.statementLine`,
              id: capital.id,
              version: capital.version,
              values: { matchedLine: fee?.id },
            }),
          )
        ).message,
      ).toMatch(/other amount|already has/);
      await run<Rec>('records.update', {
        object: `${NS}.statementLine`,
        id: capital.id,
        version: capital.version,
        values: { account: account('3000') },
      });
      expect((await startAndFinish(`workflow:${NS}.statementLine.post`, capital.id)).error).toBeUndefined();
      statement = await get('statement', statement.id);
      expect(statement.values['unmatched']).toBe('0');
      const done = await reconcile(statement);
      expect(done.values['status']).toBe('reconciled');
      const anyLine = (await lines())[0];
      expect(
        (
          await failure(
            run('records.update', {
              object: `${NS}.statementLine`,
              id: anyLine?.id,
              version: anyLine?.version,
              values: { description: 'x' },
            }),
          )
        ).code,
      ).toBe('CONFLICT');
      expect(
        (
          await failure(
            run('records.import', {
              object: `${NS}.statementLine`,
              values: { statement: statement.id },
              rows: [{ date: '2026-12-31', description: 'Late', amount: 'KES 1' }],
            }),
          )
        ).code,
      ).toBe('CONFLICT');
    });
  });

  describe('year-end close', () => {
    const report = (id: string, to: string, from?: string) =>
      statementOf({ report: `report:${NS}.${id}`, to, ...(from !== undefined ? { from } : {}) });
    const cell = async (id: string, row: string, to: string, from?: string) =>
      (await report(id, to, from)).rows.find((r) => r.id === row)?.cells['current'] ?? null;
    const year = (name: string) => create('yearEnd', { name, start: `${name}-01-01`, end: `${name}-12-31` });
    const linesOf = async (entryId: string) =>
      (await list('line', [{ field: 'entry', op: 'eq', value: entryId }]))
        .map((l) => {
          const code = [...accounts.values()].find((a) => a.id === l.values['account'])?.values['code'];
          const d = l.values['debitAmount'] as { amount: string } | null;
          const c = l.values['creditAmount'] as { amount: string } | null;
          return `${String(code)} ${d ? `Dr ${d.amount}` : `Cr ${c?.amount ?? '?'}`}`;
        })
        .sort();
    const message = (r: { error?: unknown }) => (r.error as { message?: string } | undefined)?.message ?? '';
    let y2025: Rec;

    it('closes a year: one entry on its last day moves every income and expense balance into retained earnings', async () => {
      for (const [lines, date] of [
        [
          [
            { account: '1010', debit: '100000' },
            { account: '4000', credit: '100000' },
          ],
          '2025-03-10',
        ],
        [
          [
            { account: '6100', debit: '30000' },
            { account: '1010', credit: '30000' },
          ],
          '2025-06-30',
        ],
        [
          [
            { account: '6200', debit: '5000.50' },
            { account: '1010', credit: '5000.50' },
          ],
          '2025-12-31',
        ],
      ] as const)
        await post(await draft([...lines], date));
      y2025 = await year('2025');
      expect(y2025.values['status']).toBe('open');

      const r = await startAndFinish(`workflow:${NS}.yearEnd.close`, y2025.id);
      expect(message(r)).toBe('');
      expect(r.status).toBe('completed');
      y2025 = await get('yearEnd', y2025.id);
      expect(y2025.values['status']).toBe('closed');
      const closing = await get('entry', String(y2025.values['closingEntry']));
      expect(closing.values).toMatchObject({ status: 'posted', date: '2025-12-31', yearEnd: y2025.id, number: 'GJ-2025-0004' });
      expect(closing.values['totalDebit']).toEqual(kes('100000'));
      expect(await linesOf(closing.id)).toEqual(['3200 Cr 64999.5', '4000 Dr 100000', '6100 Cr 30000', '6200 Cr 5000.5']);
    });

    it('keeps the year’s profit in its profit and loss, and the balance sheet still balances with it in retained earnings', async () => {
      expect(await cell('profitAndLoss', 'netProfit', '2025-12-31', '2025-01-01')).toBe('64999.5');
      const bs = await report('balanceSheet', '2025-12-31');
      const at = (id: string) => bs.rows.find((r) => r.id === id)?.cells['current'] ?? null;
      expect(at('retainedEarnings')).toBe('64999.5');
      expect([null, '0']).toContain(at('earnings'));
      expect(at('totalAssets')).toBe(at('liabilitiesAndEquity'));
      // The trial balance after closing has no income or expense left for the year.
      const tb = await report('trialBalance', '2025-12-31');
      const labels = tb.rows.find((r) => r.id === 'accounts')?.lines.map((l) => l.label) ?? [];
      expect(labels).not.toContain('4000 Sales');
      expect(labels).toContain('3200 Retained earnings');
    });

    it('refuses postings dated in a closed year, and closing it again', async () => {
      const late = await draft(
        [
          { account: '6100', debit: '10' },
          { account: '1010', credit: '10' },
        ],
        '2025-07-01',
      );
      expect((await failure(post(late))).message).toContain('closed year');
      await run('records.delete', { object: `${NS}.entry`, id: late.id, version: late.version });
      expect((await startAndFinish(`workflow:${NS}.yearEnd.close`, y2025.id)).status).toBe('failed');
      expect((await failure(year('2025'))).message).toContain('cannot overlap');
      expect((await failure(create('yearEnd', { name: 'Long', start: '2019-01-01', end: '2020-06-30' }))).message).toContain('53 weeks');
    });

    it('closes a loss with a debit to retained earnings, after refusing while a draft is dated in the year', async () => {
      const y = await year('2024');
      const pending = await draft([{ account: '6100', debit: '2000' }], '2024-03-01');
      const blocked = await startAndFinish(`workflow:${NS}.yearEnd.close`, y.id);
      expect(blocked.status).toBe('failed');
      expect(message(blocked)).toContain('draft entries dated in this year');
      // Refused before anything was written: the year is still open and has no entry.
      expect((await get('yearEnd', y.id)).values).toMatchObject({ status: 'open', closingEntry: null });
      await run('records.delete', { object: `${NS}.entry`, id: pending.id, version: (await get('entry', pending.id)).version });
      await post(
        await draft(
          [
            { account: '6100', debit: '2000' },
            { account: '1010', credit: '2000' },
          ],
          '2024-03-01',
        ),
      );
      await post(
        await draft(
          [
            { account: '1010', debit: '500' },
            { account: '4000', credit: '500' },
          ],
          '2024-04-01',
        ),
      );
      expect((await startAndFinish(`workflow:${NS}.yearEnd.close`, y.id)).status).toBe('completed');
      const closed = await get('yearEnd', y.id);
      expect(await linesOf(String(closed.values['closingEntry']))).toEqual(['3200 Dr 1500', '4000 Dr 500', '6100 Cr 2000']);
      expect(await cell('profitAndLoss', 'netProfit', '2024-12-31', '2024-01-01')).toBe('-1500');
    });

    it('refuses a year with nothing to close, or with no retained earnings account, and writes nothing', async () => {
      const empty = await year('2023');
      const r = await startAndFinish(`workflow:${NS}.yearEnd.close`, empty.id);
      expect(message(r)).toContain('Nothing to close');
      expect((await get('yearEnd', empty.id)).values['status']).toBe('open');

      const retained = await get('account', account('3200'));
      await run('records.update', { object: `${NS}.account`, id: retained.id, version: retained.version, values: { role: null } });
      await post(
        await draft(
          [
            { account: '1010', debit: '1' },
            { account: '4000', credit: '1' },
          ],
          '2023-05-05',
        ),
      );
      expect(message(await startAndFinish(`workflow:${NS}.yearEnd.close`, empty.id))).toContain('retained earnings role');
      const back = await get('account', account('3200'));
      await run('records.update', { object: `${NS}.account`, id: back.id, version: back.version, values: { role: 'retainedEarnings' } });
      expect(await list('entry', [{ field: 'yearEnd', op: 'eq', value: empty.id }])).toEqual([]);
    });

    it('lets only accountants close and only owners and admins reopen (not accountants), writing nothing when refused', async () => {
      const y = (await list('yearEnd', [{ field: 'name', op: 'eq', value: '2023' }]))[0];
      if (!y) throw new Error('no 2023');
      // The member was made an accountant earlier in this suite; the viewer is not one.
      const refused = await startAndFinish(`workflow:${NS}.yearEnd.close`, y.id, viewer).catch(() => ({ status: 'refused' }));
      expect(refused.status).not.toBe('completed');
      expect((await get('yearEnd', y.id)).values['status']).toBe('open');
      expect(await list('entry', [{ field: 'yearEnd', op: 'eq', value: y.id }])).toEqual([]);
      expect((await startAndFinish(`workflow:${NS}.yearEnd.reopen`, y2025.id, member)).status).toBe('failed');
      expect((await get('yearEnd', y2025.id)).values['status']).toBe('closed');
    });

    it('undoes a close only by reopening the year: the mirror is posted on the same date, and closing again gives the same figures', async () => {
      const closingId = String(y2025.values['closingEntry']);
      expect((await startAndFinish(`workflow:${NS}.reverse`, closingId)).status).toBe('failed');
      expect((await get('entry', closingId)).values['status']).toBe('posted');

      expect((await startAndFinish(`workflow:${NS}.yearEnd.reopen`, y2025.id)).status).toBe('completed');
      y2025 = await get('yearEnd', y2025.id);
      expect(y2025.values).toMatchObject({ status: 'open', closingEntry: null });
      expect((await get('entry', closingId)).values['status']).toBe('reversed');
      const mirror = (await list('entry', [{ field: 'reversalOf', op: 'eq', value: closingId }]))[0];
      expect(mirror?.values).toMatchObject({ status: 'posted', date: '2025-12-31', yearEnd: y2025.id });
      // Open again: the earnings are back under earnings not yet closed, and the year’s profit is unchanged.
      // Earnings not yet closed add up every open year: 2025's profit and 2023's KES 1 (2023 is still open).
      expect(await cell('balanceSheet', 'earnings', '2025-12-31')).toBe('65000.5');
      expect(await cell('profitAndLoss', 'netProfit', '2025-12-31', '2025-01-01')).toBe('64999.5');

      expect((await startAndFinish(`workflow:${NS}.yearEnd.close`, y2025.id)).status).toBe('completed');
      y2025 = await get('yearEnd', y2025.id);
      expect(await linesOf(String(y2025.values['closingEntry']))).toEqual([
        '3200 Cr 64999.5',
        '4000 Dr 100000',
        '6100 Cr 30000',
        '6200 Cr 5000.5',
      ]);
      // Retained earnings add up every closed year: 2025's profit less 2024's loss.
      expect(await cell('balanceSheet', 'retainedEarnings', '2025-12-31')).toBe('63499.5');
    });

    it('takes opening balances imported into an entry’s lines, naming accounts by code or name', async () => {
      const opening = await create('entry', { date: '2022-12-31', journal: general.id, memo: 'Opening balances' });
      const rows = [
        { account: '1010', debitAmount: '250,000.00', creditAmount: '' },
        { account: 'Equipment', debitAmount: '80,000.00', creditAmount: '' },
        { account: '2000', debitAmount: '', creditAmount: '30,000.00' },
        { account: '9999', debitAmount: '', creditAmount: '1.00' },
      ];
      const opts = { object: `${NS}.line`, values: { entry: opening.id }, currency: 'KES' };
      const bad = await run<{ ok: boolean; errors: { row: number; message: string }[] }>('records.import', { ...opts, rows });
      expect(bad.errors).toEqual([{ row: 4, message: 'Account: no account called "9999"' }]);
      const good = [...rows.slice(0, 3), { account: 'Opening balance equity', debitAmount: '', creditAmount: '300,000.00' }];
      expect(await run('records.import', { ...opts, rows: good })).toMatchObject({ ok: true, created: 4 });
      const posted = await post(await get('entry', opening.id));
      expect(posted.values['status']).toBe('posted');
      expect(await linesOf(opening.id)).toEqual(['1010 Dr 250000', '1500 Dr 80000', '2000 Cr 30000', '3900 Cr 300000']);
    });
  });

  describe('reports built from blocks', () => {
    type Groups = { rows: { labels: string[]; values: Record<string, string | null> }[]; total: { values: Record<string, string | null> } };
    type Run = {
      blocks: { id: string; kind: string }[];
      datasets: Record<
        string,
        Groups & { rows: unknown[]; records?: { values: Record<string, unknown>; labels: Record<string, string> }[] }
      >;
    };
    const runIt = (id: string, input: Record<string, unknown>) =>
      run<Run>('reports.run', { report: `report:${NS}.${id}`, compare: 'none', ...input });
    const statementRow = (r: Run, row: string, col = 'current') =>
      (r.datasets['statement'] as unknown as { rows: { id: string; cells: Record<string, string | null> }[] }).rows.find(
        (x) => x.id === row,
      )?.cells[col] ?? null;

    it('profit and loss: figures and charts agree with the statement beside them', async () => {
      const r = await runIt('profitAndLoss', { from: '2026-01-01', to: '2026-12-31' });
      expect(r.blocks.map((b) => b.kind)).toEqual(['kpi', 'kpi', 'kpi', 'kpi', 'combo', 'waterfall', 'donut', 'bar', 'statement']);
      const monthly = r.datasets['monthly'] as unknown as Groups;
      // Every month of the year, and the year's net profit equal to the statement's.
      expect(monthly.rows).toHaveLength(12);
      expect(monthly.rows[0]?.labels[0]).toBe('Jan 2026');
      expect(Number(monthly.total.values['netProfit'])).toBe(Number(statementRow(r, 'netProfit')));
      expect(Number(monthly.total.values['revenue'])).toBe(Number(statementRow(r, 'revenue')));
      // The months add up to the year.
      const sumMonths = monthly.rows.reduce((t, m) => t + Number(m.values['netProfit'] ?? 0), 0);
      expect(sumMonths).toBeCloseTo(Number(monthly.total.values['netProfit']), 2);
      const expenses = r.datasets['expenses'] as unknown as Groups;
      const spent = expenses.rows.reduce((t, m) => t + Number(m.values['spent'] ?? 0), 0);
      const statementCosts =
        Number(statementRow(r, 'costOfSales') ?? 0) +
        Number(statementRow(r, 'operatingExpenses') ?? 0) +
        Number(statementRow(r, 'otherExpenses') ?? 0);
      expect(spent).toBeCloseTo(statementCosts, 2);
      expect(expenses.rows.length).toBeLessThanOrEqual(7);
    });

    it('balance sheet: assets less liabilities is the equity, matching the statement', async () => {
      const r = await runIt('balanceSheet', { to: '2026-12-31' });
      const pos = (r.datasets['position'] as unknown as Groups).total.values;
      expect(Number(pos['assets'])).toBe(Number(statementRow(r, 'totalAssets')));
      expect(Number(pos['liabilities'])).toBe(Number(statementRow(r, 'totalLiabilities')));
      expect(Number(pos['equity'])).toBe(Number(statementRow(r, 'totalEquity')));
      const groups = r.datasets['assets'] as unknown as Groups;
      expect(groups.rows.map((x) => x.labels[0])).toContain('Bank and cash');
    });

    it('receivables aging: open and past-due totals, the largest balances, the overdue list', async () => {
      const r = await runIt('invoiceAging', { to: '2026-12-31' });
      const totals = (r.datasets['totals'] as unknown as Groups).total.values;
      expect(Number(totals['open'])).toBe(Number(statementRow(r, 'total', 'balance')));
      expect(Number(totals['overdue'])).toBeGreaterThan(0);
      expect(Number(totals['overdueShare'])).toBeCloseTo((Number(totals['overdue']) / Number(totals['open'])) * 100, 4);
      const list = r.datasets['overdueList'] as unknown as {
        records: { values: Record<string, unknown>; labels: Record<string, string> }[];
      };
      expect(list.records.length).toBeGreaterThan(0);
      expect(list.records.every((x) => String(x.values['dueDate']) < '2026-12-31')).toBe(true);
      expect(list.records[0]?.labels['customer']).toBe('Mama Mboga Ltd');
    });

    it('finance overview: cash and what is owed now, the period by month, the latest payments', async () => {
      const r = await runIt('overview', { from: '2026-01-01', to: '2026-12-31' });
      const owed = (r.datasets['owed'] as unknown as Groups).total.values['receivable'];
      const aging = await runIt('invoiceAging', { to: '2099-12-31' });
      expect(Number(owed)).toBe(Number((aging.datasets['totals'] as unknown as Groups).total.values['open']));
      expect(Number((r.datasets['cash'] as unknown as Groups).total.values['cash'])).not.toBeNaN();
      const payments = r.datasets['payments'] as unknown as { records: unknown[] };
      expect(payments.records.length).toBeGreaterThan(0);
    });
  });

  describe('foreign currency and settings', () => {
    const usd = (amount: string) => ({ amount, currency: 'USD' });
    const lines = async (entryId: string) =>
      Object.fromEntries(
        (await list('line', [{ field: 'entry', op: 'eq', value: entryId }])).map((l) => [
          [...accounts.entries()].find(([, a]) => a.id === l.values['account'])?.[0] ?? '?',
          [
            (l.values['debit'] as { amount: string } | null)?.amount ?? null,
            (l.values['credit'] as { amount: string } | null)?.amount ?? null,
            l.values['appliedRate'],
          ],
        ]),
      );
    const entryOf = async (link: string, id: string) =>
      (await list('entry', [{ field: link, op: 'eq', value: id }])).find((e) => e.values['status'] !== 'draft');
    let client: Rec;
    let invoice: Rec;

    it('issues a dollar invoice at the day’s rate, numbered by the pattern in Settings', async () => {
      await run('workspace.update', { locale: { currencies: ['USD'] } });
      await run('rates.set', { from: 'USD', to: 'KES', day: '2026-11-30', rate: '129.5' });
      await run('rates.set', { from: 'USD', to: 'KES', day: '2026-12-20', rate: '131' });
      await run('settings.set', { module: 'accounting', setting: 'invoiceNumbering', value: 'EXP-{YY}{MM}-{###}' });
      await run('settings.set', { module: 'accounting', setting: 'defaultTerms', value: '45' });
      client = await create('contact', { name: 'Nairobi Exports Inc', isCustomer: true, termsDays: null });
      invoice = await create('invoice', { customer: client.id, date: '2026-12-01' });
      // No terms on the document or the contact: the default terms from Settings.
      expect(invoice.values['dueDate']).toBe('2027-01-15');
      await create('invoiceLine', {
        invoice: invoice.id,
        description: 'Consulting',
        account: account('4100'),
        quantity: '1',
        unitPrice: usd('100'),
      });
      // A second line in another currency is refused; one invoice, one currency.
      expect(
        (
          await failure(
            create('invoiceLine', { invoice: invoice.id, description: 'Extra', account: account('4100'), unitPrice: kes('10') }),
          )
        ).message,
      ).toContain('one currency');
      invoice = await get('invoice', invoice.id);
      expect(invoice.values).toMatchObject({ total: usd('100'), totalRate: '129.5', totalBase: kes('12950') });
      expect((await startAndFinish(`workflow:${NS}.invoice.open`, invoice.id)).error).toBeUndefined();
      invoice = await get('invoice', invoice.id);
      expect(invoice.values).toMatchObject({ status: 'issued', number: 'EXP-2612-001' });
      expect(await lines((await entryOf('invoice', invoice.id))?.id ?? '')).toEqual({
        '1100': ['12950', null, '129.5'],
        '4100': [null, '12950', '129.5'],
      });
    });

    it('posts the realised exchange gain when the dollars arrive at a better rate', async () => {
      const pay = await create('payment', {
        direction: 'received',
        contact: client.id,
        date: '2026-12-20',
        amount: usd('100'),
        account: account('1010'),
        reference: 'SWIFT 42',
      });
      expect(pay.values).toMatchObject({ amountRate: '131', amountBase: kes('13100') });
      expect((await failure(create('allocation', { payment: pay.id, invoice: invoice.id, amount: kes('100') }))).message).toContain(
        'in its own currency',
      );
      await create('allocation', { payment: pay.id, invoice: invoice.id, amount: usd('100') });
      expect((await startAndFinish(`workflow:${NS}.payment.post`, pay.id)).error).toBeUndefined();
      const entry = await entryOf('payment', pay.id);
      expect(entry?.values).toMatchObject({ status: 'posted', totalDebit: kes('13100'), totalCredit: kes('13100'), difference: kes('0') });
      expect(await lines(entry?.id ?? '')).toEqual({
        '1010': ['13100', null, '131'],
        '1100': [null, '12950', '129.5'],
        '4920': [null, '150', '1'],
      });
      expect((await get('invoice', invoice.id)).values).toMatchObject({ status: 'paid', balance: usd('0') });
    });

    it('takes the entry date’s rate on a journal line with no rate typed, and refuses a day without one', async () => {
      const e = await draft([
        { account: '1010', debit: '1310' },
        { account: '1000', credit: '1310' },
      ]);
      const line = await create('line', { entry: e.id, account: account('6900'), debitAmount: usd('10') });
      expect(line.values).toMatchObject({ appliedRate: '131', debit: kes('1310') });
      const early = await create('entry', { journal: general.id, date: '2026-01-02' });
      expect((await failure(create('line', { entry: early.id, account: account('6900'), debitAmount: usd('10') }))).message).toContain(
        'no exchange rate',
      );
    });

    describe('revaluation of open foreign balances', () => {
      const eur = (amount: string) => ({ amount, currency: 'EUR' });
      let dollars: Rec;
      let invoice2: Rec;
      let bill2: Rec;

      it('keeps an account held in dollars in dollars', async () => {
        await run('workspace.update', { locale: { currencies: ['USD', 'EUR'] } });
        await run('rates.set', { from: 'EUR', to: 'KES', day: '2026-11-30', rate: '140' });
        await run('rates.set', { from: 'EUR', to: 'KES', day: '2026-12-28', rate: '145' });
        dollars = await create('account', {
          code: '1030',
          name: 'Dollar account',
          type: 'asset',
          group: 'bankAndCash',
          role: 'bank',
          currency: 'USD',
        });
        accounts.set('1030', dollars);
        const e = await create('entry', { journal: general.id, date: '2026-12-10', memo: 'Dollars deposited' });
        expect((await failure(create('line', { entry: e.id, account: dollars.id, debitAmount: kes('12950') }))).message).toContain(
          'held in another currency',
        );
        await create('line', { entry: e.id, account: dollars.id, debitAmount: usd('100'), rate: '129.5' });
        await create('line', { entry: e.id, account: account('3900'), creditAmount: kes('12950') });
        await post(await get('entry', e.id));
      });

      it('values open invoices, bills and dollar accounts again on the day, and reverses it the next day', async () => {
        invoice2 = await create('invoice', { customer: client.id, date: '2026-12-05' });
        await create('invoiceLine', {
          invoice: invoice2.id,
          description: 'Design',
          account: account('4100'),
          quantity: '1',
          unitPrice: usd('200'),
        });
        expect((await startAndFinish(`workflow:${NS}.invoice.open`, invoice2.id)).error).toBeUndefined();
        const supplierEu = await create('contact', { name: 'Berlin Parts GmbH', isCustomer: false, isSupplier: true });
        bill2 = await create('bill', { supplier: supplierEu.id, date: '2026-12-02' });
        await create('billLine', { bill: bill2.id, description: 'Parts', account: account('5000'), quantity: '1', unitPrice: eur('50') });
        expect((await startAndFinish(`workflow:${NS}.bill.open`, bill2.id)).error).toBeUndefined();
        expect((await get('bill', bill2.id)).values).toMatchObject({ totalRate: '140', totalBase: kes('7000') });
        // Paid in part after the revaluation date: still fully open on the day.
        const later = await create('payment', {
          direction: 'received',
          contact: client.id,
          date: '2027-01-05',
          amount: usd('50'),
          account: account('1010'),
        });
        await create('allocation', { payment: later.id, invoice: invoice2.id, amount: usd('50') });

        const rv = await create('revaluation', { name: 'December 2026', date: '2026-12-31' });
        const done = await startAndFinish(`workflow:${NS}.revaluation.run`, rv.id);
        expect(done.error).toBeUndefined();
        const after = await get('revaluation', rv.id);
        expect(after.values['status']).toBe('posted');
        const rows = await list('revaluationLine', [{ field: 'revaluation', op: 'eq', value: rv.id }]);
        const byText = Object.fromEntries(
          rows.map((r) => [
            String(r.values['description']),
            [
              (r.values['open'] as { amount: string }).amount,
              (r.values['carrying'] as { amount: string }).amount,
              r.values['closingRate'],
              (r.values['adjustment'] as { amount: string }).amount,
            ],
          ]),
        );
        // The first invoice was paid on the 20th, before the day: nothing open, nothing to value.
        expect(byText).toEqual({
          [`Invoice ${String((await get('invoice', invoice2.id)).values['number'])}`]: ['200', '25900', '131', '300'],
          [`Bill ${String((await get('bill', bill2.id)).values['number'])}`]: ['50', '7000', '145', '-250'],
          'Balance held in another currency': ['100', '12950', '131', '150'],
        });
        const entry = await get('entry', String(after.values['entry']));
        expect(entry.values).toMatchObject({ date: '2026-12-31', status: 'reversed', totalDebit: kes('450'), totalCredit: kes('450') });
        expect(await lines(entry.id)).toEqual({
          '1100': ['300', null, '1'],
          '2000': [null, '250', '1'],
          '1030': ['150', null, '1'],
          '4930': [null, '200', '1'],
        });
        const mirror = await get('entry', String(after.values['reversalEntry']));
        expect(mirror.values).toMatchObject({ date: '2027-01-01', status: 'posted', reversalOf: entry.id, totalDebit: kes('450') });
        expect(await lines(mirror.id)).toEqual({
          '1100': [null, '300', '1'],
          '2000': ['250', null, '1'],
          '1030': [null, '150', '1'],
          '4930': ['200', null, '1'],
        });
        // Posted means fixed, and it runs once.
        expect((await startAndFinish(`workflow:${NS}.revaluation.run`, rv.id)).status).toBe('failed');
      });

      it('says when there is nothing to revalue', async () => {
        // On the 1st only the first invoice was open, and the rate was still the one it was posted at.
        const rv = await create('revaluation', { name: 'Early', date: '2026-12-01' });
        const r = await startAndFinish(`workflow:${NS}.revaluation.run`, rv.id);
        expect(r.status).toBe('failed');
        expect(JSON.stringify(r.error)).toContain('Nothing to revalue');
        expect((await get('revaluation', rv.id)).values['status']).toBe('draft');
      });
    });
  });

  it('shows another workspace nothing', async () => {
    const s = await p.identity.signUp({ email: 'other@books.test', password: PASS, displayName: 'Other', workspaceName: 'Other' });
    await p.access.flush();
    const other: CommandContext = {
      tenantId: s.tenantId,
      actor: { type: 'user', id: s.session.user.id },
      access: p.access.for(s.tenantId, { type: 'user', id: s.session.user.id }),
    };
    expect((await failure(p.bus.execute(other, 'records.list', { object: `${NS}.entry` }))).code).toBe('NOT_FOUND');
  });
});
