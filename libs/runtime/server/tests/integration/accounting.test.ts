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
  await run('metadata.apply', {
    expectedVersion: 0,
    changeSet: { title: 'Install Accounting', source: 'user', ops: [{ op: 'installModule', module: 'accounting', version: '0.1.0' }] },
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
    expect(chart.length).toBe(42);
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
    expect((await list('account')).length).toBe(42);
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
      run<{ rows: Row[]; currency: string; previous?: { from?: string; to: string } }>(
        'reports.run',
        { report: `report:${NS}.${id}`, to, ...(from !== undefined ? { from } : {}) },
        as,
      );
    const row = (rows: Row[], id: string) => rows.find((r) => r.id === id);

    const tb = await report('trialBalance', '2026-12-31');
    expect(tb.currency).toBe('KES');
    const total = row(tb.rows, 'total');
    expect(total?.cells['debit']).toBe(total?.cells['credit']);
    // Drafts and the unbalanced entry are not in it; the reversed fuel entry nets to nothing.
    const labels = row(tb.rows, 'accounts')?.lines.map((l) => l.label) ?? [];
    expect(labels).toContain('6100 Rent');
    expect(labels).not.toContain('6400 Transport and fuel');
    expect(row(tb.rows, 'accounts')?.lines.find((l) => l.label === '6100 Rent')?.cells).toEqual({ debit: '45000', credit: null });

    const pnl = await report('profitAndLoss', '2026-12-31', '2026-12-01');
    expect(pnl.previous).toEqual({ from: '2026-10-31', to: '2026-11-30' });
    expect(row(pnl.rows, 'revenue')?.cells['current']).toBe('12935');
    expect(row(pnl.rows, 'operatingExpenses')?.lines.map((l) => [l.label, l.cells['current']])).toEqual([
      ['6100 Rent', '45000'],
      ['6200 Utilities', '3200'],
      ['6300 Telephone and internet', '2500'],
      ['6600 Office supplies', '700'],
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
