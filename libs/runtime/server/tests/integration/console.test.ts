/**
 * The operator console's client side (ADR 0031) on real Postgres and OpenFGA: clients and their
 * facts, staff notes, suspension, and support access the workspace's owner approves from their own
 * workspace, with every read logged and shown to that owner.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext } from '@ew/platform/commands';
import { SecretBox } from '@ew/platform/secrets';
import type { StaffActor } from '@ew/platform/staff';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '../../src';
import { TestStaff } from './staff-helpers';

const PASS = 'a long and memorable passphrase';
const clock = new FixedClock(new Date('2026-12-25T08:00:00Z'));
let t: TestDatabase;
let p: Platform;
let staff: TestStaff;
let owner: StaffActor;
let support: StaffActor;
let ops: StaffActor;
let reviewer: StaffActor;
let shop: { tenant: string; owner: string; member: string };

const ctx = (tenantId: string, actor: Actor): CommandContext => ({ tenantId, actor, access: p.access.for(tenantId, actor) });
const run = <T = unknown>(tenantId: string, as: string, command: string, input: unknown = {}) =>
  p.bus.execute(ctx(tenantId, { type: 'user', id: as }), command, input) as Promise<T>;
async function code(x: Promise<unknown>): Promise<string> {
  try {
    await x;
    return 'OK';
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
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
      storeName: `ew-console-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
  });
  staff = new TestStaff(p, clock);
  owner = await staff.owner();
  support = await staff.invite(owner, 'help@epochweave.test', ['support']);
  ops = await staff.invite(owner, 'ops@epochweave.test', ['operations']);
  reviewer = await staff.invite(owner, 'rev@epochweave.test', ['reviewer']);
  const s = await p.identity.signUp({ email: 'boss@shop.test', password: PASS, displayName: 'Boss', workspaceName: 'Corner Shop' });
  const m = await p.identity.signUp({ email: 'clerk@shop.test', password: PASS, displayName: 'Clerk', workspaceName: 'Clerk own' });
  const inv = await p.identity.invite(s.tenantId, s.session.user.id, 'clerk@shop.test', 'admin');
  await p.identity.acceptInvitation(inv.token, m.session.user);
  shop = { tenant: s.tenantId, owner: s.session.user.id, member: m.session.user.id };
  await p.access.flush();
}, 180_000);
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('clients', () => {
  it('support and operations find a workspace by name or owner email; reviewers cannot', async () => {
    const byName = await p.console.clients(support, 'corner');
    expect(byName).toMatchObject([
      {
        id: shop.tenant,
        name: 'Corner Shop',
        ownerEmail: 'boss@shop.test',
        ownerName: 'Boss',
        members: 2,
        timeZone: 'UTC',
        sandboxes: 0,
        suspended: null,
      },
    ]);
    expect((await p.console.clients(ops, 'boss@shop')).map((c) => c.id)).toEqual([shop.tenant]);
    expect(await code(p.console.clients(reviewer))).toBe('FORBIDDEN');
  });

  it('notes are for staff only', async () => {
    await p.console.addNote(support, shop.tenant, 'Called about invoice numbering');
    expect((await p.console.client(ops, shop.tenant)).notes).toMatchObject([{ staffName: 'help', body: 'Called about invoice numbering' }]);
    expect(await code(p.console.addNote(ops, shop.tenant, 'Ops cannot write notes'))).toBe('FORBIDDEN');
    const seen = await run<{ activity: { action: string }[] }>(shop.tenant, shop.owner, 'support.activity');
    expect(seen.activity.map((e) => e.action)).not.toContain('client.note');
  });

  it('suspending needs a fresh code; the workspace is suspended until restored', async () => {
    expect(await code(p.console.suspend(support, shop.tenant, 'Unpaid and unreachable', staff.code(support)))).toBe('FORBIDDEN');
    expect(await code(p.console.suspend(ops, shop.tenant, 'Unpaid and unreachable', '123456'))).toBe('VALIDATION_FAILED');
    const s = await p.console.suspend(ops, shop.tenant, 'Sending spam through workflows', staff.code(ops));
    expect(s.suspended?.reason).toBe('Sending spam through workflows');
    expect(await p.workspaceSuspended(shop.tenant)).toMatchObject({ reason: 'Sending spam through workflows' });
    const seen = await run<{ activity: { action: string; reason: string }[] }>(shop.tenant, shop.owner, 'support.activity');
    expect(seen.activity[0]).toMatchObject({ action: 'client.suspend', reason: 'Sending spam through workflows' });
    await p.console.restore(ops, shop.tenant, 'Owner fixed the workflow');
    expect(await p.workspaceSuspended(shop.tenant)).toBeNull();
  });
});

describe('support access', () => {
  it('nothing inside a workspace without the owner’s approval', async () => {
    expect(await code(p.console.setup(support, shop.tenant))).toBe('FORBIDDEN');
    expect(await code(p.console.runs(support, shop.tenant))).toBe('FORBIDDEN');
  });

  it('the owner approves in their workspace; an admin and an agent cannot; reads are logged and shown', async () => {
    const g = await p.console.requestAccess(support, shop.tenant, { reason: 'Invoices do not post', hours: 24 });
    const list = await run<{ requests: { id: string; staffName: string; status: string }[] }>(shop.tenant, shop.owner, 'support.requests');
    expect(list.requests).toMatchObject([{ id: g.id, staffName: 'help', status: 'requested' }]);
    expect(await code(run(shop.tenant, shop.member, 'support.decide', { request: g.id, approve: true }))).toBe('FORBIDDEN');
    const agent = await p.identity.createAgent({ tenantId: shop.tenant, userId: shop.owner, name: 'Helper bot', role: 'owner' });
    await p.access.flush();
    expect(
      await code(
        p.bus.execute(ctx(shop.tenant, { type: 'agent', id: agent.agent.id, onBehalfOf: shop.owner }), 'support.decide', {
          request: g.id,
          approve: true,
        }),
      ),
    ).toBe('FORBIDDEN');
    await run(shop.tenant, shop.owner, 'support.decide', { request: g.id, approve: true });

    const setup = await p.console.setup(support, shop.tenant);
    expect(setup.metadataVersion).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(setup.objects)).toBe(true);
    expect(await p.console.runs(support, shop.tenant, 'failed')).toEqual([]);
    // Another staff member's request is theirs alone.
    expect(await code(p.console.setup(owner, shop.tenant))).toBe('FORBIDDEN');

    const seen = await run<{ activity: { action: string; staffName: string }[] }>(shop.tenant, shop.owner, 'support.activity');
    expect(seen.activity.slice(0, 3).map((e) => e.action)).toEqual(['support.read', 'support.read', 'support.request']);

    await run(shop.tenant, shop.owner, 'support.end', { request: g.id });
    expect(await code(p.console.setup(support, shop.tenant))).toBe('FORBIDDEN');
  });

  it('another workspace sees none of it', async () => {
    const other = await p.identity.signUp({ email: 'b@other.test', password: PASS, displayName: 'B', workspaceName: 'Other' });
    await p.access.flush();
    expect((await run<{ requests: unknown[] }>(other.tenantId, other.session.user.id, 'support.requests')).requests).toEqual([]);
    expect((await run<{ activity: unknown[] }>(other.tenantId, other.session.user.id, 'support.activity')).activity).toEqual([]);
  });
});
