/**
 * Sandboxes end to end (ADR 0029) on real Postgres, OpenFGA and the engine: a copy with records and
 * settings, changes there not reaching the source, promotion as a checked version, conflicts,
 * no outside calls, no sandboxes of sandboxes, and deletion leaving nothing behind.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext } from '@ew/platform/commands';
import { createTestDatabase, tenantSchema, type TestDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '../../src';

const PASS = 'a long and memorable passphrase';
const clock = new FixedClock(new Date('2026-12-25T08:00:00Z'));
let t: TestDatabase;
let p: Platform;
let source: string;
let owner: string;
let member: string;

const ctxOf = (tenantId: string, id: string): CommandContext => {
  const actor: Actor = { type: 'user', id };
  return { tenantId, actor, access: p.access.for(tenantId, actor) };
};
const run = <T = unknown>(tenantId: string, command: string, input: unknown, as = owner): Promise<T> =>
  p.bus.execute(ctxOf(tenantId, as), command, input) as Promise<T>;
async function failure(x: Promise<unknown>): Promise<{ code?: string; message?: string; details?: Record<string, unknown> }> {
  try {
    await x;
    return {};
  } catch (e) {
    return e as { code?: string; message?: string; details?: Record<string, unknown> };
  }
}
const def = (id: string, type: string, props: Record<string, unknown>) => ({ op: 'upsertEntry', entry: { op: 'define', id, type, props } });
const field = (object: string, key: string, type: string) =>
  def(`field:${object}.${key}`, 'field', { object, key, type, label: key.charAt(0).toUpperCase() + key.slice(1) });
async function version(tenantId: string): Promise<number> {
  const h = await run<{ version: number }[]>(tenantId, 'metadata.history', {});
  return h.at(-1)?.version ?? 0;
}
async function apply(tenantId: string, ops: unknown[], title = 'Change'): Promise<number> {
  try {
    const r = await run<{ version: number }>(tenantId, 'metadata.apply', {
      expectedVersion: await version(tenantId),
      changeSet: { title, source: 'user', ops },
    });
    return r.version;
  } catch (e) {
    const report = (e as { details?: { report?: { issues?: unknown[] } } }).details?.report;
    throw new Error(`${title}: ${JSON.stringify(report?.issues ?? e)}`, { cause: e });
  }
}
type Rec = { id: string; version: number; values: Record<string, unknown> };
const titles = async (tenantId: string) =>
  (await run<{ records: Rec[] }>(tenantId, 'records.list', { object: 'custom.item' })).records.map((r) => r.values['title']).sort();

beforeAll(async () => {
  t = await createTestDatabase();
  p = await createPlatform({
    schema: { ownerUrl: t.urls.ownerUrl },
    systemUrl: t.urls.systemUrl,
    appUrl: t.urls.appUrl,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-sandbox-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
  });
  const s = await p.identity.signUp({ email: 'owner@sandbox.test', password: PASS, displayName: 'Owner', workspaceName: 'Duka' });
  source = s.tenantId;
  owner = s.session.user.id;
  await p.access.flush();
  const inv = await run<{ token: string }>(source, 'members.invite', { email: 'member@sandbox.test', role: 'member' });
  const u = await p.identity.signUp({ email: 'member@sandbox.test', password: PASS, displayName: 'Member', workspaceName: 'X' });
  await p.identity.acceptInvitation(inv.token, u.session.user);
  member = u.session.user.id;
  await p.access.flush();
  await apply(source, [
    def('object:custom.item', 'object', { key: 'custom.item', labelSingular: 'Item', labelPlural: 'Items', titleField: 'title' }),
    field('custom.item', 'title', 'text'),
    field('custom.item', 'qty', 'integer'),
  ]);
  await run(source, 'records.create', { object: 'custom.item', values: { title: 'Sugar', qty: 4 } });
  await run(source, 'records.create', { object: 'custom.item', values: { title: 'Salt', qty: 9 } });
  await run(source, 'rates.set', { from: 'USD', to: 'KES', day: '2026-12-24', rate: '129.5' });
  await run(source, 'workspace.update', { name: 'Duka', locale: { baseCurrency: 'KES' } }).catch(() => undefined);
});
afterAll(async () => {
  await p.close();
  await t.drop();
});

let sandbox: string;

describe('sandboxes', () => {
  it('only metadata managers make one', async () => {
    expect((await failure(run(source, 'sandboxes.create', { name: 'Try', copyRecords: false }, member))).code).toBe('FORBIDDEN');
  });

  it('copies metadata, records and the workspace’s own rates; the maker owns it', async () => {
    const made = await run<{ id: string; name: string }>(source, 'sandboxes.create', { name: 'Duka sandbox', copyRecords: true });
    sandbox = made.id;
    await p.access.flush();
    expect(made.name).toBe('Duka sandbox');
    expect(await titles(sandbox)).toEqual(['Salt', 'Sugar']);
    expect(await run<{ dismissed: boolean }>(sandbox, 'setup.status', {})).toMatchObject({ dismissed: true });
    expect((await p.identity.workspaces(owner)).map((w) => w.tenantId)).toContain(sandbox);
    expect((await p.identity.workspaces(member)).map((w) => w.tenantId)).not.toContain(sandbox);
    const rates = await run<{ rate: string; day: string }[]>(sandbox, 'rates.history', { from: 'USD', to: 'KES' });
    expect(rates.map((r) => r.rate)).toContain('129.5');
    expect(await run(sandbox, 'sandboxes.current', {})).toMatchObject({
      sandbox: { sourceId: source, sourceName: 'Duka', baseVersion: 1 },
    });
    expect(await run(source, 'sandboxes.current', {})).toEqual({ sandbox: null });
    const list = await run<{ sandboxes: { id: string; copiedRecords: boolean; createdBy: { name: string } }[] }>(
      source,
      'sandboxes.list',
      {},
    );
    expect(list.sandboxes).toMatchObject([{ id: sandbox, copiedRecords: true, createdBy: { name: 'Owner' } }]);
  });

  it('keeps the two apart: records and metadata changed in the sandbox do not reach the source', async () => {
    const r = (await run<{ records: Rec[] }>(sandbox, 'records.list', { object: 'custom.item' })).records.find(
      (x) => x.values['title'] === 'Salt',
    );
    if (!r) throw new Error('no Salt');
    await run(sandbox, 'records.update', { object: 'custom.item', id: r.id, version: r.version, values: { title: 'Sea salt' } });
    await apply(sandbox, [field('custom.item', 'price', 'money')], 'Add price');
    expect(await titles(source)).toEqual(['Salt', 'Sugar']);
    expect(await titles(sandbox)).toEqual(['Sea salt', 'Sugar']);
    expect(await version(source)).toBe(1);
  });

  it('previews and promotes the change as one checked version, which can be rolled back', async () => {
    const preview = await run<{ ops: { op: string; entry?: { id: string } }[]; conflicts: string[]; report: { ok: boolean } }>(
      source,
      'sandboxes.preview',
      { sandbox },
    );
    expect(preview.conflicts).toEqual([]);
    expect(preview.ops.map((o) => `${o.op} ${o.entry?.id ?? ''}`)).toEqual(['upsertEntry field:custom.item.price']);
    expect(preview.report.ok).toBe(true);
    const out = await run<{ version: number; ops: number }>(source, 'sandboxes.promote', { sandbox });
    expect(out).toEqual({ version: 2, ops: 1 });
    const history = await run<{ version: number; title: string }[]>(source, 'metadata.history', {});
    expect(history.at(-1)).toMatchObject({ version: 2, title: 'Promote sandbox Duka sandbox' });
    // The source now has the field: a record can use it.
    const priced = await run<Rec>(source, 'records.create', {
      object: 'custom.item',
      values: { title: 'Tea', price: { amount: '120.00', currency: 'KES' } },
    });
    expect(priced.values['price']).toMatchObject({ amount: '120', currency: 'KES' });
    await run(source, 'records.delete', { object: 'custom.item', id: priced.id, version: priced.version });
    // Records stay where they are.
    expect(await titles(source)).toEqual(['Salt', 'Sugar']);
    // Nothing more to promote until the sandbox changes again.
    expect((await failure(run(source, 'sandboxes.promote', { sandbox }))).code).toBe('CONFLICT');
    const back = { toVersion: 1, expectedVersion: 2 };
    // The field that was promoted goes with what is stored in it, so that is asked first.
    expect((await failure(run(source, 'metadata.rollback', back))).code).toBe('DESTRUCTIVE_CHANGE_NEEDS_APPROVAL');
    await run(source, 'metadata.rollback', { ...back, approveDestructive: true });
    expect(await version(source)).toBe(3);
  });

  it('refuses to promote what both sides changed, and lists it', async () => {
    await apply(
      source,
      [def('field:custom.item.qty', 'field', { object: 'custom.item', key: 'qty', type: 'integer', label: 'Count' })],
      'Rename here',
    );
    await apply(
      sandbox,
      [def('field:custom.item.qty', 'field', { object: 'custom.item', key: 'qty', type: 'integer', label: 'Quantity' })],
      'Rename quantity',
    );
    const e = await failure(run(source, 'sandboxes.promote', { sandbox }));
    expect(e.code).toBe('CONFLICT');
    expect(e.details?.['conflicts']).toEqual(['field:custom.item.qty also changed in the workspace since the sandbox was made']);
  });

  it('never calls outside services, and has no sandboxes of its own', async () => {
    await run(sandbox, 'connections.define', {
      connection: { key: 'shop', kind: 'http', name: 'Shop', config: { baseUrl: 'https://shop.example.test/api' } },
    });
    const e = await failure(run(sandbox, 'connections.test', { key: 'shop' }));
    expect(e.code).toBe('FORBIDDEN');
    expect(e.message).toContain('Sandboxes do not call outside services');
    expect((await failure(run(sandbox, 'sandboxes.create', { name: 'Deeper', copyRecords: false }))).code).toBe('CONFLICT');
  });

  it('deletes a sandbox with everything in it; the source is untouched', async () => {
    await run(source, 'sandboxes.delete', { sandbox });
    expect((await t.owner.query('SELECT 1 FROM pg_namespace WHERE nspname = $1', [tenantSchema(sandbox)])).rowCount).toBe(0);
    expect((await t.owner.query('SELECT 1 FROM ew.tenants WHERE id = $1', [sandbox])).rowCount).toBe(0);
    expect((await t.owner.query('SELECT 1 FROM ew.memberships WHERE tenant_id = $1', [sandbox])).rowCount).toBe(0);
    expect(await titles(source)).toEqual(['Salt', 'Sugar']);
    expect((await run<{ sandboxes: unknown[] }>(source, 'sandboxes.list', {})).sandboxes).toEqual([]);
    expect((await failure(run(source, 'sandboxes.preview', { sandbox }))).code).toBe('NOT_FOUND');
  });

  it('an empty sandbox has the metadata and no records', async () => {
    const made = await run<{ id: string }>(source, 'sandboxes.create', { name: 'Empty', copyRecords: false });
    await p.access.flush();
    expect(await titles(made.id)).toEqual([]);
    await run(source, 'sandboxes.delete', { sandbox: made.id });
  });
});
