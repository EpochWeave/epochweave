/**
 * Record layouts and calculated fields end to end (ADR 0018, ADR 0019) with the showcase fixture:
 * invoices and quotes share a document layout, line amounts and document totals are calculated on
 * save, and workspaces change layouts, the sidebar and screens through commands.
 * Real Postgres, OpenFGA and logic engine.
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
const NS = 'fixtureshowcase';
const clock = new FixedClock(new Date('2026-12-24T08:00:00Z'));
let t: TestDatabase;
let p: Platform;
let tenant: string;
let owner: string;
let viewer: string;

interface Rec {
  id: string;
  version: number;
  values: Record<string, unknown>;
}
interface Resolved {
  version: number;
  components: { id: string; type: string; props: Record<string, unknown>; definedBy: string }[];
}

const ctxOf = (id: string): CommandContext => {
  const actor: Actor = { type: 'user', id };
  return { tenantId: tenant, actor, access: p.access.for(tenant, actor) };
};
const run = <T = unknown>(command: string, input: unknown, as = owner): Promise<T> =>
  p.bus.execute(ctxOf(as), command, input) as Promise<T>;
const version = async (): Promise<number> => (await run<Resolved>('metadata.resolved', {})).version;
const component = async (id: string) => (await run<Resolved>('metadata.resolved', {})).components.find((c) => c.id === id);
const create = (object: string, values: Record<string, unknown>) => run<Rec>('records.create', { object: `${NS}.${object}`, values });
const get = (object: string, id: string) => run<Rec>('records.get', { object: `${NS}.${object}`, id });
const kes = (amount: string) => ({ amount, currency: 'KES' });
async function failure(x: Promise<unknown>): Promise<{ code?: string; message?: string }> {
  try {
    await x;
    return {};
  } catch (e) {
    return e as { code?: string; message?: string };
  }
}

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
      storeName: `ew-show-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
  });
  const s = await p.identity.signUp({ email: 'owner@show.test', password: PASS, displayName: 'Owner', workspaceName: 'Showcase' });
  tenant = s.tenantId;
  owner = s.session.user.id;
  await p.access.flush();
  await run('metadata.apply', {
    expectedVersion: 0,
    changeSet: {
      title: 'Install the showcase',
      source: 'user',
      ops: [{ op: 'installModule', module: 'fixture-showcase', version: '1.0.0' }],
    },
  });
  const inv = await run<{ token: string }>('members.invite', { email: 'viewer@show.test', role: 'viewer' });
  const v = await p.identity.signUp({ email: 'viewer@show.test', password: PASS, displayName: 'Viewer', workspaceName: 'V' });
  await p.identity.acceptInvitation(inv.token, v.session.user);
  viewer = v.session.user.id;
  await p.access.flush();
}, 120_000);

afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('calculated fields', () => {
  it('fill line amounts and keep the invoice total equal to the sum of its lines', async () => {
    const customer = await create('person', { name: 'Wanjiru Kamau' });
    const inv = await create('invoice', { number: 'INV-1', customer: customer.id });
    expect(inv.values['total'] ?? null).toBeNull();
    const a = await create('invoiceLine', { invoice: inv.id, description: 'Rent', qty: 1, price: kes('45000'), amount: kes('1') });
    expect(a.values['amount']).toEqual(kes('45000'));
    const b = await create('invoiceLine', { invoice: inv.id, description: 'Water', qty: 12, price: kes('350.50') });
    expect(b.values['amount']).toEqual(kes('4206'));
    expect((await get('invoice', inv.id)).values).toMatchObject({ total: kes('49206'), lineCount: '2' });

    const changed = await run<Rec>('records.update', { object: `${NS}.invoiceLine`, id: b.id, version: b.version, values: { qty: 2 } });
    expect(changed.values['amount']).toEqual(kes('701'));
    expect((await get('invoice', inv.id)).values).toMatchObject({ total: kes('45701'), lineCount: '2' });

    await run('records.delete', { object: `${NS}.invoiceLine`, id: a.id, version: a.version });
    expect((await get('invoice', inv.id)).values).toMatchObject({ total: kes('701'), lineCount: '1' });
  });

  it('restore a deleted line into its invoice total, and let only those who could delete it restore it', async () => {
    const inv = await create('invoice', { number: 'INV-R1', customer: (await create('person', { name: 'Rehema' })).id });
    const a = await create('invoiceLine', { invoice: inv.id, description: 'Rent', qty: 1, price: kes('1000') });
    await create('invoiceLine', { invoice: inv.id, description: 'Water', qty: 1, price: kes('250') });
    await run('records.delete', { object: `${NS}.invoiceLine`, id: a.id, version: a.version });
    expect((await get('invoice', inv.id)).values).toMatchObject({ total: kes('250'), lineCount: '1' });

    const listed = await run<{ records: { record: Rec; deletedBy: { id: string } }[] }>('records.deleted', { object: `${NS}.invoiceLine` });
    const gone = listed.records.find((d) => d.record.id === a.id);
    expect(gone?.record.values['description']).toBe('Rent');

    // A viewer sees nothing to restore and may not restore it.
    expect(
      (await failure(run('records.restore', { object: `${NS}.invoiceLine`, id: a.id, version: gone?.record.version ?? 0 }, viewer))).code,
    ).toBe('FORBIDDEN');
    await run('records.restore', { object: `${NS}.invoiceLine`, id: a.id, version: gone?.record.version ?? 0 });
    expect((await get('invoice', inv.id)).values).toMatchObject({ total: kes('1250'), lineCount: '2' });
  });

  it('price a till line from the product it names', async () => {
    const bread = await create('product', { name: 'Bread', price: kes('65') });
    const sale = await create('sale', {});
    expect(sale.values['status']).toBe('open');
    const line = await create('saleLine', { sale: sale.id, product: bread.id, qty: 2 });
    expect(line.values['amount']).toEqual(kes('130'));
    expect((await get('sale', sale.id)).values).toMatchObject({ total: kes('130'), lineCount: '1' });
    const fresh = await get('sale', sale.id);
    const paid = await run<Rec>('records.transition', { object: `${NS}.sale`, id: sale.id, version: fresh.version, event: 'payMpesa' });
    expect(paid.values['status']).toBe('paidMpesa');
  });

  it('let save rules see calculated values and refuse a non-positive rent', async () => {
    expect((await failure(create('lease', { unit: 'A1', rent: kes('0') }))).message).toContain('The rent must be more than 0');
  });
});

describe('layouts, navigation and screens', () => {
  it('ship with the module and serve invoices and quotes alike', async () => {
    expect((await component(`object:${NS}.invoice`))?.props['layout']).toBe(`layout:${NS}.document`);
    expect((await component(`object:${NS}.quote`))?.props['layout']).toBe(`layout:${NS}.document`);
    expect((await component(`layout:${NS}.document`))?.definedBy).toBe('module:fixture-showcase');
  });

  it('save a workspace change to a module layout, kept as a patch', async () => {
    const before = await component(`layout:${NS}.document`);
    const note: Record<string, unknown> = { id: 'note', kind: 'section', label: 'Notes', position: 99 };
    const elements = [...(before?.props['elements'] as Record<string, unknown>[]).filter((e) => e['id'] !== 'validUntil'), note];
    await run('layouts.save', {
      id: `layout:${NS}.document`,
      expectedVersion: await version(),
      props: { name: 'Sales document', template: 'document', elements },
    });
    const after = await component(`layout:${NS}.document`);
    expect(after?.props['name']).toBe('Sales document');
    const ids = (after?.props['elements'] as { id: string }[]).map((e) => e.id);
    expect(ids).not.toContain('validUntil');
    expect(ids.at(-1)).toBe('note');
  });

  it('refuse a layout that shows a field none of its objects have', async () => {
    const f = await failure(
      run('layouts.save', {
        id: `layout:${NS}.document`,
        expectedVersion: await version(),
        props: {
          name: 'Broken',
          template: 'document',
          elements: [
            { id: 's', kind: 'section' },
            { id: 'x', kind: 'field', parent: 's', field: 'nope' },
          ],
        },
      }),
    );
    expect(f.code).toBe('VALIDATION_FAILED');
  });

  it('save the sidebar and a screen, and let only people with manageViews do it', async () => {
    const nav = {
      elements: [
        { id: 'home', kind: 'page', page: 'home' },
        { id: 'money', kind: 'folder', label: 'Money' },
        { id: 'invoices', kind: 'object', object: `${NS}.invoice`, parent: 'money' },
        { id: 'till', kind: 'screen', screen: `screen:${NS}.till` },
      ],
    };
    expect(
      (await failure(run('navigation.save', { id: 'navigation:workspace', expectedVersion: await version(), props: nav }, viewer))).code,
    ).toBe('FORBIDDEN');
    await run('navigation.save', { id: 'navigation:workspace', expectedVersion: await version(), props: nav });
    expect((await component('navigation:workspace'))?.props['elements']).toEqual(nav.elements);

    const till = await component(`screen:${NS}.till`);
    await run('screens.save', { id: `screen:${NS}.till`, expectedVersion: await version(), props: { ...till?.props, name: 'Front till' } });
    expect((await component(`screen:${NS}.till`))?.props['name']).toBe('Front till');
  });

  it('tell people what they may do with a record, without changing what they may do', async () => {
    const c = await create('company', { name: 'Access Ltd' });
    const input = { object: `${NS}.company`, id: c.id };
    expect(await run('records.access', input)).toEqual({ update: true, delete: true, move: true });
    expect(await run('records.access', input, viewer)).toEqual({ update: false, delete: false, move: false });
    // The answer is only a hint for screens: the change itself is still refused.
    expect((await failure(run('records.update', { ...input, version: c.version, values: { name: 'X' } }, viewer))).code).toBe('FORBIDDEN');
  });

  it('let an object switch layouts', async () => {
    // Fields of the lease layout that tickets lack are skipped for tickets.
    await run('layouts.use', { object: `${NS}.ticket`, layout: `layout:${NS}.lease`, expectedVersion: await version() });
    expect((await component(`object:${NS}.ticket`))?.props['layout']).toBe(`layout:${NS}.lease`);
    await run('layouts.use', { object: `${NS}.ticket`, layout: `layout:${NS}.ticket`, expectedVersion: await version() });
    expect((await component(`object:${NS}.ticket`))?.props['layout']).toBe(`layout:${NS}.ticket`);
    expect(
      (await failure(run('layouts.use', { object: `${NS}.ticket`, layout: 'layout:custom.none', expectedVersion: await version() }))).code,
    ).toBe('VALIDATION_FAILED');
  });
});
