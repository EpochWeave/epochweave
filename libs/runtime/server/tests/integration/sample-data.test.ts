/** Sample data (WP-46): loaded through the normal write path in one transaction, without events, and taken away again. */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SampleDataPreview, SampleDataStatus } from '@ew/platform/commands';
import type { RecordJson } from '@ew/platform/data';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { DomainError, FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '../../src';
import { s3 } from './storage';

const PASS = 'a long and memorable passphrase';
const NS = 'fixtureshowcase';
// 23:30 in Nairobi: already the next day there, still the 27th in UTC.
const clock = new FixedClock(new Date('2026-12-27T21:30:00Z'));
let t: TestDatabase;
let p: Platform;

interface Workspace {
  readonly id: string;
  readonly owner: string;
}

const run = <T>(w: Workspace, name: string, input: unknown = {}, user = w.owner): Promise<T> => {
  const actor = { type: 'user' as const, id: user };
  return p.bus.execute({ tenantId: w.id, actor, access: p.access.for(w.id, actor) }, name, input) as Promise<T>;
};
const failure = async (work: Promise<unknown>): Promise<DomainError> => {
  const e = await work.then(
    () => undefined,
    (x: unknown) => x,
  );
  if (e instanceof DomainError) return e;
  throw new Error(`expected a refusal, got ${String(e)}`);
};
const records = async (w: Workspace, object: string): Promise<RecordJson[]> =>
  (await run<{ records: RecordJson[] }>(w, 'records.list', { object, limit: 500 })).records;
const status = (w: Workspace) => run<SampleDataStatus>(w, 'sampleData.status');
const loadedRecords = async (w: Workspace): Promise<number> => (await status(w)).loaded.reduce((n, o) => n + o.records, 0);
const apply = async (w: Workspace, ops: unknown[]): Promise<void> => {
  const { version } = await run<{ version: number }>(w, 'metadata.resolved');
  await run(w, 'metadata.apply', { expectedVersion: version, changeSet: { title: 'Set up', source: 'user', ops } });
};
const define = (type: string, id: string, props: Record<string, unknown>) => ({
  op: 'upsertEntry',
  entry: { op: 'define', id: `${type}:${id}`, type, props },
});
/** Ask, and let the worker carry it out. */
const act = async (w: Workspace, name: string, input: unknown = {}): Promise<SampleDataStatus> => {
  await run(w, name, input);
  expect(await p.sampleData.runNext()).toBe(true);
  return status(w);
};
const count = async (sqlText: string, w: Workspace): Promise<number> =>
  Number((await t.db.owner.query<{ n: string }>(sqlText, [w.id])).rows[0]?.n);

let people = 0;
async function workspace(name: string, showcase = true): Promise<Workspace> {
  people += 1;
  const s = await p.identity.signUp({ email: `o${String(people)}@sample.test`, password: PASS, displayName: 'Owner', workspaceName: name });
  await p.access.settle();
  const w = { id: s.tenantId, owner: s.session.user.id };
  await run(w, 'workspace.setTimeZone', { timeZone: 'Africa/Nairobi' });
  if (showcase) await apply(w, [{ op: 'installModule', module: 'fixture-showcase', version: '1.0.0' }]);
  return w;
}

beforeAll(async () => {
  t = await createTestDatabase();
  p = await createPlatform({
    ownerUrl: (t.db.owner.options as { connectionString: string }).connectionString,
    appUrl: (t.db.app.options as { connectionString: string }).connectionString,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-sample-test-${randomBytes(6).toString('hex')}`,
    },
    files: { store: s3 },
    clock,
  });
}, 120_000);
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('loading', () => {
  it('fills in linked records, days around today, statuses, defaults and totals, and starts nothing', async () => {
    const w = await workspace('Loads');
    // A workflow that would answer every new person and every paid invoice.
    await apply(w, [
      define('workflow', 'custom.greet', {
        name: 'Greet',
        trigger: { type: 'recordEvent', object: `${NS}.person`, event: 'created' },
        steps: [{ id: 'note', type: 'recordCreate', object: `${NS}.company`, values: { name: 'Made by a workflow' } }],
      }),
    ]);
    expect(await status(w)).toMatchObject({
      defined: [{ id: `sample:${NS}.demo`, name: 'A small landlord', records: 10 }],
      loaded: [],
      running: null,
    });
    await run(w, 'sampleData.load');
    expect(await status(w)).toMatchObject({ running: 'load', loaded: [] });
    expect((await failure(run(w, 'sampleData.load'))).code).toBe('CONFLICT');
    expect(await p.sampleData.runNext()).toBe(true);
    expect(await p.sampleData.runNext()).toBe(false);
    expect(await status(w)).toMatchObject({ running: null, error: null });
    expect(await loadedRecords(w)).toBe(10);

    const [amina] = (await records(w, `${NS}.person`)).filter((r) => r.values['name'] === 'Amina Otieno (sample)');
    const [lease] = await records(w, `${NS}.lease`);
    expect(lease?.values).toMatchObject({ tenant: amina?.id, status: 'signed', start: '2026-09-29', end: '2027-09-29' });
    const paid = (await records(w, `${NS}.invoice`)).find((r) => r.values['number'] === 'S-1');
    // One rent at 45,000 (its quantity is the form's default) and three times 350.50.
    expect(paid?.values).toMatchObject({
      status: 'paid',
      issued: '2026-12-08',
      lineCount: '2',
      total: { amount: '46051.5', currency: 'KES' },
    });
    const history = await run<{ action: string }[]>(w, 'records.history', { object: `${NS}.invoice`, id: paid?.id });
    expect(history.length).toBeGreaterThan(2);

    expect(await count("SELECT count(*) AS n FROM ew.outbox WHERE tenant_id = $1 AND type LIKE 'record.%'", w)).toBe(0);
    await p.events.relay();
    await p.workflows.tick();
    expect(await count('SELECT count(*) AS n FROM ew.workflow_runs WHERE tenant_id = $1', w)).toBe(0);
    // Work done by people afterwards starts workflows as always.
    await run(w, 'records.create', { object: `${NS}.person`, values: { name: 'A real person' } });
    await p.events.relay();
    await p.workflows.tick();
    expect(await count('SELECT count(*) AS n FROM ew.workflow_runs WHERE tenant_id = $1', w)).toBe(1);
  });

  it('leaves nothing when one element is refused, and names it', async () => {
    const w = await workspace('Fails');
    await apply(w, [
      {
        op: 'upsertEntry',
        entry: {
          op: 'patch',
          id: `sample:${NS}.demo`,
          elements: [{ id: 'bad', object: `${NS}.lease`, values: { unit: 'B1', rent: { amount: '-5', currency: 'KES' } } }],
        },
      },
    ]);
    const after = await act(w, 'sampleData.load');
    expect(after).toMatchObject({ running: null, loaded: [], error: 'A small landlord, "bad": The rent must be more than 0' });
    for (const object of ['person', 'invoice', 'lease']) expect(await records(w, `${NS}.${object}`)).toEqual([]);
    expect(await count('SELECT count(*) AS n FROM ew.audit_log WHERE tenant_id = $1', w)).toBe(0);
    expect(await count('SELECT count(*) AS n FROM ew.sample_records WHERE tenant_id = $1', w)).toBe(0);
  });

  it('does not duplicate: a second load is refused, and a request run twice changes nothing', async () => {
    const w = await workspace('Twice');
    await act(w, 'sampleData.load');
    expect((await failure(run(w, 'sampleData.load'))).message).toContain('loaded already');
    await t.db.owner.query("UPDATE ew.sample_requests SET action = 'load' WHERE tenant_id = $1", [w.id]);
    expect(await p.sampleData.runNext()).toBe(true);
    expect(await records(w, `${NS}.person`)).toHaveLength(2);
  });

  it('tries an unexpected failure three times, then says so', async () => {
    const w = await workspace('Unlucky');
    await run(w, 'sampleData.load');
    await t.db.owner.query('REVOKE INSERT ON ew.sample_records FROM ew_app');
    try {
      for (let i = 0; i < 3; i += 1) await expect(p.sampleData.runNext()).rejects.toThrow(/permission denied/);
    } finally {
      await t.db.owner.query('GRANT INSERT ON ew.sample_records TO ew_app');
    }
    expect(await p.sampleData.runNext()).toBe(false);
    expect(await status(w)).toMatchObject({ running: null, loaded: [], error: expect.stringContaining('nothing was changed') as string });
    expect(await records(w, `${NS}.person`)).toEqual([]);
  });

  it('plays the roles a status change is limited to, and follows elements in order', async () => {
    const w = await workspace('Own sample', false);
    await apply(w, [
      define('object', 'custom.req', { key: 'custom.req', labelSingular: 'Request', labelPlural: 'Requests', titleField: 'title' }),
      define('field', 'custom.req.title', { object: 'custom.req', key: 'title', type: 'text', label: 'Title', required: true }),
      define('field', 'custom.req.at', { object: 'custom.req', key: 'at', type: 'datetime', label: 'At' }),
      define('field', 'custom.req.number', {
        object: 'custom.req',
        key: 'number',
        type: 'text',
        label: 'Number',
        sequence: { pattern: 'R-{###}', on: 'create' },
      }),
      define('field', 'custom.req.status', {
        object: 'custom.req',
        key: 'status',
        type: 'status',
        label: 'Status',
        options: ['open', 'approved'].map((id) => ({ id, label: id })),
      }),
      define('flow', 'custom.req', {
        object: 'custom.req',
        name: 'Request',
        initial: 'open',
        states: { open: { on: { approve: { target: 'approved', roles: ['manager'] } } }, approved: { type: 'final' } },
      }),
      define('sample', 'custom.demo', {
        name: 'Requests',
        elements: [
          { id: 'b', object: 'custom.req', values: { title: 'Second' }, position: 2 },
          { id: 'a', object: 'custom.req', values: { title: 'First', at: { $day: 1, $time: '08:15' } }, position: 1 },
          { id: 'a2', change: 'a', values: { title: 'First, approved' }, events: ['approve'], position: 3 },
        ],
      }),
    ]);
    expect((await act(w, 'sampleData.load')).error).toBeNull();
    const loaded = await records(w, 'custom.req');
    expect(loaded.map((r) => [r.values['number'], r.values['title'], r.values['status']]).sort()).toEqual([
      ['R-001', 'First, approved', 'approved'],
      ['R-002', 'Second', 'open'],
    ]);
    expect(loaded.find((r) => r.values['number'] === 'R-001')?.values['at']).toBe('2026-12-29T05:15:00.000Z');

    // With nothing but sample data gone, the first real request is number 1.
    await act(w, 'sampleData.remove');
    const real = await run<RecordJson>(w, 'records.create', { object: 'custom.req', values: { title: 'Real' } });
    expect(real.values['number']).toBe('R-001');
    // Once people have records there, numbers never go back.
    await act(w, 'sampleData.load');
    await act(w, 'sampleData.remove');
    const next = await run<RecordJson>(w, 'records.create', { object: 'custom.req', values: { title: 'Real too' } });
    expect(next.values['number']).toBe('R-004');
  });
});

describe('removing and resetting', () => {
  it('asks when a person’s record uses sample records, and keeps exactly what it needs', async () => {
    const w = await workspace('Keeps');
    await act(w, 'sampleData.load');
    const amina = (await records(w, `${NS}.person`)).find((r) => r.values['name'] === 'Amina Otieno (sample)');
    const mine = await run<RecordJson>(w, 'records.create', { object: `${NS}.ticket`, values: { subject: 'Mine', requester: amina?.id } });
    const alone = await run<RecordJson>(w, 'records.create', { object: `${NS}.company`, values: { name: 'My company' } });

    const preview = await run<SampleDataPreview>(w, 'sampleData.preview');
    expect(preview).toMatchObject({
      records: 10,
      changed: 0,
      usedTotal: 1,
      // Amina and the company she links to.
      kept: 2,
      used: [{ sample: { title: 'Amina Otieno (sample)' }, by: { object: `${NS}.ticket`, id: mine.id, title: 'Mine' } }],
    });
    for (const action of ['sampleData.remove', 'sampleData.reset']) {
      const refused = await failure(run(w, action));
      expect(refused.code).toBe('CONFLICT');
      expect(refused.details['used']).toHaveLength(1);
    }
    expect(await loadedRecords(w)).toBe(10);

    expect(await act(w, 'sampleData.remove', { keepUsed: true })).toMatchObject({ loaded: [], error: null });
    expect((await records(w, `${NS}.person`)).map((r) => r.id)).toEqual([amina?.id]);
    expect((await records(w, `${NS}.company`)).map((r) => r.values['name']).sort()).toEqual(['My company', 'Nyali Homes (sample)']);
    expect(await records(w, `${NS}.ticket`)).toEqual([mine]);
    expect(await run(w, 'records.get', { object: `${NS}.company`, id: alone.id })).toEqual(alone);
    expect(await records(w, `${NS}.invoice`)).toEqual([]);
    // Paid invoices are gone although people cannot delete them, and nobody is offered them back.
    expect((await run<{ records: unknown[] }>(w, 'records.deleted', { object: `${NS}.invoice` })).records).toEqual([]);
    expect((await failure(run(w, 'sampleData.remove'))).message).toContain('no sample data');
  });

  it('sees a sample record someone linked to their own, and refuses when that happens after asking', async () => {
    const w = await workspace('Links');
    await act(w, 'sampleData.load');
    const mine = await run<RecordJson>(w, 'records.create', { object: `${NS}.person`, values: { name: 'Mine' } });
    await run(w, 'sampleData.remove');
    const [lease] = await records(w, `${NS}.lease`);
    await run(w, 'records.update', { object: `${NS}.lease`, id: lease?.id, version: lease?.version, values: { tenant: mine.id } });
    expect(await p.sampleData.runNext()).toBe(true);
    expect((await status(w)).error).toContain('meanwhile');
    expect(await loadedRecords(w)).toBe(10);
    expect(await run<SampleDataPreview>(w, 'sampleData.preview')).toMatchObject({
      usedTotal: 1,
      used: [{ sample: { object: `${NS}.lease` }, by: { id: mine.id } }],
    });
    // Undoing the link settles it.
    await run(w, 'records.delete', { object: `${NS}.person`, id: mine.id, version: mine.version });
    expect(await act(w, 'sampleData.remove')).toMatchObject({ loaded: [], error: null });
  });

  it('resets to how it was, with days around the new today', async () => {
    const w = await workspace('Resets');
    await act(w, 'sampleData.load');
    const lease = (await records(w, `${NS}.lease`))[0];
    const ticket = (await records(w, `${NS}.ticket`))[0];
    await run(w, 'records.update', {
      object: `${NS}.lease`,
      id: lease?.id,
      version: lease?.version,
      values: { unit: 'Changed in a demo' },
    });
    await run(w, 'records.transition', { object: `${NS}.ticket`, id: ticket?.id, version: ticket?.version, event: 'solve' });
    expect(await run<SampleDataPreview>(w, 'sampleData.preview')).toMatchObject({ changed: 2, usedTotal: 0 });
    clock.advance(7 * 86_400_000);
    try {
      expect(await act(w, 'sampleData.reset')).toMatchObject({ error: null });
      expect((await records(w, `${NS}.lease`)).map((r) => [r.values['unit'], r.values['start']])).toEqual([['A4 (sample)', '2026-10-06']]);
      expect((await records(w, `${NS}.ticket`)).map((r) => r.values['status'])).toEqual(['open']);
      expect(await loadedRecords(w)).toBe(10);
    } finally {
      clock.advance(-7 * 86_400_000);
    }
  });
});

describe('a module that leaves', () => {
  it('takes its sample records with it, does not stop others from loading, and knows them when it returns', async () => {
    const w = await workspace('Module leaves');
    await act(w, 'sampleData.load');
    await apply(w, [{ op: 'uninstallModule', module: 'fixture-showcase' }]);
    expect(await status(w)).toMatchObject({ defined: [], loaded: [] });
    await apply(w, [
      define('object', 'custom.item', { key: 'custom.item', labelSingular: 'Item', labelPlural: 'Items' }),
      define('field', 'custom.item.name', { object: 'custom.item', key: 'name', type: 'text', label: 'Name' }),
      define('sample', 'custom.items', { name: 'Items', elements: [{ id: 'a', object: 'custom.item', values: { name: 'A' } }] }),
    ]);
    expect((await act(w, 'sampleData.load')).loaded).toEqual([{ object: 'custom.item', label: 'Items', records: 1 }]);
    await apply(w, [{ op: 'installModule', module: 'fixture-showcase', version: '1.0.0' }]);
    expect(await loadedRecords(w)).toBe(11);
    await act(w, 'sampleData.remove');
    expect(await records(w, `${NS}.person`)).toEqual([]);
  });
});

describe('who may, and whose', () => {
  it('only people who manage the setup load, reset, remove or preview; everyone sees that there is sample data', async () => {
    const w = await workspace('Roles');
    await act(w, 'sampleData.load');
    const invited = await run<{ token: string }>(w, 'members.invite', { email: 'client@sample.test', role: 'client' });
    const joined = await p.identity.joinByInvitation({ token: invited.token, displayName: 'Client', password: PASS });
    await p.access.settle();
    const client = joined.session.user.id;
    for (const name of ['load', 'reset', 'remove', 'preview'])
      expect((await failure(run(w, `sampleData.${name}`, {}, client))).code).toBe('FORBIDDEN');
    expect((await run<SampleDataStatus>(w, 'sampleData.status', {}, client)).loaded.length).toBeGreaterThan(0);
  });

  it('keeps workspaces apart: one neither sees nor removes another’s sample data', async () => {
    const [a, b] = [await workspace('A'), await workspace('B')];
    await act(a, 'sampleData.load');
    expect((await status(b)).loaded).toEqual([]);
    const seen = await t.db.withTenant(b.id, (c) => c.query('SELECT 1 FROM ew.sample_records UNION ALL SELECT 1 FROM ew.sample_requests'));
    expect(seen.rows).toEqual([]);
    await act(b, 'sampleData.load');
    await act(b, 'sampleData.remove');
    expect(await loadedRecords(a)).toBe(10);
  });

  it('a sandbox that copies the records still knows which are sample', async () => {
    const w = await workspace('With a sandbox');
    await act(w, 'sampleData.load');
    const made = await run<{ id: string }>(w, 'sandboxes.create', { name: 'Try', copyRecords: true });
    await p.access.settle();
    const sandbox = { id: made.id, owner: w.owner };
    expect(await loadedRecords(sandbox)).toBe(10);
    await act(sandbox, 'sampleData.remove');
    expect(await records(sandbox, `${NS}.person`)).toEqual([]);
    expect(await records(w, `${NS}.person`)).toHaveLength(2);
  });
});
