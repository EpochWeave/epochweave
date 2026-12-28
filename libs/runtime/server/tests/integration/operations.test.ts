/**
 * Operator console part B (ADR 0034) on real Postgres and OpenFGA: customer accounts, ownership
 * changes, platform switches, announcements, health, and a workspace's end of life (deletion with a
 * waiting period, cancellation, deletion with a tombstone the staff log keeps, full export).
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineCommand, type CommandContext } from '@ew/platform/commands';
import { base32Decode, hotp, totpStep, logMailer } from '@ew/platform/identity';
import { SecretBox } from '@ew/platform/secrets';
import type { StaffActor } from '@ew/platform/staff';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '../../src';
import { TestStaff } from './staff-helpers';

const PASS = 'a long and memorable passphrase';
const clock = new FixedClock(new Date('2026-12-26T08:00:00Z'));
const mail = logMailer(() => undefined);
let t: TestDatabase;
let p: Platform;
let staff: TestStaff;
let owner: StaffActor;
let support: StaffActor;
let ops: StaffActor;
let reviewer: StaffActor;
let shop: { tenant: string; owner: string; clerk: string; ownerToken: string };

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
      storeName: `ew-ops-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
    mailer: mail,
    webUrl: 'https://app.example',
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
    // Stands in for the AI composer's commands, which the ai switch governs.
    commands: () => [
      defineCommand({
        name: 'composer.draft',
        title: 'Draft',
        description: 'A stand-in composer command.',
        requires: 'member',
        readOnly: true,
        ai: true,
        surfaces: { ui: 'Compose', ai: false },
        input: z.object({}),
        handler: () => Promise.resolve({ drafted: true }),
      }),
    ],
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
  shop = { tenant: s.tenantId, owner: s.session.user.id, clerk: m.session.user.id, ownerToken: s.token };
  await p.access.flush();
}, 180_000);
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('customer accounts', () => {
  it('support finds an account by email and sees how it is secured, never secrets', async () => {
    const found = await p.accounts.search(support, 'boss@');
    expect(found).toMatchObject([
      { id: shop.owner, email: 'boss@shop.test', name: 'Boss', locked: false, mfa: false, hasPassword: true, workspaces: 1 },
    ]);
    const detail = await p.accounts.account(support, shop.owner);
    expect(detail.memberships).toEqual([{ tenantId: shop.tenant, name: 'Corner Shop', role: 'owner' }]);
    expect(detail.activeSessions).toBe(1);
    expect(JSON.stringify(detail)).not.toMatch(/password_hash|token/);
    expect(await code(p.accounts.search(reviewer, 'boss'))).toBe('FORBIDDEN');
  });

  it('ends sessions and emails a reset link the staff member never sees, logging each with its reason', async () => {
    const before = mail.sent.length;
    await p.accounts.sendPasswordReset(support, shop.owner, 'Customer called; cannot sign in');
    const sent = mail.sent.slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe('boss@shop.test');
    expect(sent[0]?.text).toContain('https://app.example/reset-password#token=');
    const after = await p.accounts.endSessions(support, shop.owner, 'Lost laptop, sign out everywhere');
    expect(after.activeSessions).toBe(0);
    expect(await code(p.identity.authenticate(shop.ownerToken))).toBe('UNAUTHENTICATED');
    expect(after.activity.map((e) => e.action)).toEqual(['account.endSessions', 'account.sendPasswordReset']);
    expect(await code(p.accounts.endSessions(support, shop.owner, 'no'))).toBe('VALIDATION_FAILED');
  });

  it('resets two-factor and locks only with a fresh code; operations lock, support cannot', async () => {
    const { secret } = await p.identity.beginMfa(shop.clerk);
    await p.identity.enableMfa(shop.clerk, hotp(base32Decode(secret), totpStep(clock.now())));
    expect((await p.accounts.account(support, shop.clerk)).account.mfa).toBe(true);
    expect(await code(p.accounts.resetTwoFactor(support, shop.clerk, 'Lost phone and recovery codes; ID checked', '000000'))).toBe(
      'VALIDATION_FAILED',
    );
    const reset = await p.accounts.resetTwoFactor(support, shop.clerk, 'Lost phone and recovery codes; ID checked', staff.code(support));
    expect(reset.account.mfa).toBe(false);
    expect(await code(p.identity.signIn('clerk@shop.test', PASS))).toBe('OK');

    expect(await code(p.accounts.lock(support, shop.clerk, 'Account sending spam', staff.code(support)))).toBe('FORBIDDEN');
    const locked = await p.accounts.lock(ops, shop.clerk, 'Account sending spam', staff.code(ops));
    expect(locked.account.locked).toBe(true);
    expect(await code(p.identity.signIn('clerk@shop.test', PASS))).toBe('UNAUTHENTICATED');
    await p.accounts.unlock(ops, shop.clerk, 'Owner confirmed it was them');
    expect(await code(p.identity.signIn('clerk@shop.test', PASS))).toBe('OK');
  });
});

describe('ownership changes', () => {
  it('staff owners make a member the owner with a fresh code; the owners are told and permissions follow', async () => {
    expect(await code(p.accounts.members(support, shop.tenant))).toBe('FORBIDDEN');
    expect((await p.accounts.members(owner, shop.tenant)).map((m) => m.role)).toEqual(['owner', 'admin']);
    const before = mail.sent.length;
    await p.accounts.transferOwnership(
      owner,
      shop.tenant,
      { userId: shop.clerk, demoteOthers: true, reason: 'Founder left; board letter on file' },
      staff.code(owner),
    );
    expect((await p.accounts.members(owner, shop.tenant)).map((m) => [m.name, m.role])).toEqual([
      ['Clerk', 'owner'],
      ['Boss', 'admin'],
    ]);
    expect(
      mail.sent
        .slice(before)
        .map((m) => m.to)
        .sort(),
    ).toEqual(['boss@shop.test', 'clerk@shop.test']);
    await p.access.flush();
    expect(await code(run(shop.tenant, shop.clerk, 'support.requests'))).toBe('OK');
    expect(await code(run(shop.tenant, shop.owner, 'support.requests'))).toBe('FORBIDDEN');
    const log = await p.console.log(owner, { tenantId: shop.tenant });
    expect(log[0]).toMatchObject({ action: 'client.transferOwnership', reason: 'Founder left; board letter on file' });
  });
});

describe('platform switches', () => {
  it('turn a feature off for everyone (with a fresh code) or for one workspace, and refuse its commands', async () => {
    expect((await p.operations.switches(reviewer)).map((s) => [s.key, s.enabled])).toEqual([
      ['signups', true],
      ['ai', true],
      ['publishing', true],
      ['workspaceConnectors', false],
    ]);
    expect(await code(p.operations.setSwitch(ops, 'signups', false, 'Abuse wave from bots'))).toBe('FORBIDDEN');
    expect(await code(p.operations.setSwitch(owner, 'signups', false, 'Abuse wave from bots', '000000'))).toBe('VALIDATION_FAILED');
    await p.operations.setSwitch(owner, 'signups', false, 'Abuse wave from bots', staff.code(owner));
    expect(await p.switches.enabled('signups')).toBe(false);
    expect(await code(p.switches.require('signups'))).toBe('FEATURE_OFF');
    await p.operations.setSwitch(owner, 'signups', true, 'Bots blocked at the edge');
    expect(await p.switches.enabled('signups')).toBe(true);

    await p.operations.setWorkspaceSwitch(owner, shop.tenant, 'ai', false, 'Customer asked for AI to be off');
    expect(await code(run(shop.tenant, shop.clerk, 'composer.draft', {}))).toBe('FEATURE_OFF');
    expect(await code(run(shop.tenant, shop.owner, 'composer.draft', {}))).toBe('FEATURE_OFF');
    expect((await p.operations.switches(owner)).find((s) => s.key === 'ai')?.offIn).toEqual([
      { tenantId: shop.tenant, name: 'Corner Shop' },
    ]);
    await p.operations.setWorkspaceSwitch(owner, shop.tenant, 'ai', null, 'Back to the platform default');
    expect(await code(run(shop.tenant, shop.clerk, 'composer.draft', {}))).toBe('OK');
    expect(await code(p.operations.setWorkspaceSwitch(owner, shop.tenant, 'signups', false, 'Not per workspace'))).toBe(
      'VALIDATION_FAILED',
    );
  });
});

describe('announcements and health', () => {
  it('show a notice from its start until it ends or is ended', async () => {
    const start = new Date(clock.now().getTime() + 3_600_000).toISOString();
    const list = await p.operations.announce(ops, {
      title: 'Planned maintenance',
      body: 'Saturday 02:00 to 03:00 EAT; saving may pause for a few minutes.',
      tone: 'attention',
      startsAt: start,
      reason: 'Database upgrade',
    });
    expect(list[0]).toMatchObject({ title: 'Planned maintenance', state: 'scheduled', createdBy: 'ops' });
    expect(await p.announcements.live(clock.now())).toEqual([]);
    expect(await p.announcements.live(new Date(clock.now().getTime() + 2 * 3_600_000))).toMatchObject([{ title: 'Planned maintenance' }]);
    await p.operations.endAnnouncement(ops, list[0]?.id ?? '', 'Upgrade moved to next week');
    expect(await p.announcements.live(new Date(clock.now().getTime() + 2 * 3_600_000))).toEqual([]);
    expect(await code(p.operations.announce(support, { title: 'Hi', body: '', tone: 'info', reason: 'Testing it' }))).toBe('FORBIDDEN');
  });

  it('reports counts of what needs attention', async () => {
    const h = await p.operations.health(reviewer);
    expect(h.database.ok).toBe(true);
    expect(h.database.latestMigration).toBeTruthy();
    expect(h.workspaces.total).toBeGreaterThanOrEqual(2);
    expect(h.events.dead).toBe(0);
  });
});

describe('a workspace’s end of life', () => {
  it('exports everything to its owners only, as one JSON document', async () => {
    await run(shop.tenant, shop.clerk, 'metadata.apply', {
      expectedVersion: 0,
      changeSet: {
        title: 'Install the showcase',
        source: 'user',
        ops: [{ op: 'installModule', module: 'fixture-showcase', version: '1.0.0' }],
      },
    });
    await run(shop.tenant, shop.clerk, 'records.create', { object: 'fixtureshowcase.company', values: { name: 'Savannah Grocers' } });
    let text = '';
    for await (const part of p.lifecycle.export(ctx(shop.tenant, { type: 'user', id: shop.clerk }))) text += part;
    const doc = JSON.parse(text) as {
      format: string;
      workspace: { name: string };
      members: unknown[];
      records: Record<string, { values: { name?: string } }[]>;
    };
    expect(doc.format).toBe('epochweave.export/1');
    expect(doc.workspace.name).toBe('Corner Shop');
    expect(doc.members).toHaveLength(2);
    expect(doc.records['fixtureshowcase.company']?.map((r) => r.values.name)).toEqual(['Savannah Grocers']);
  });

  it('is deleted only by an owner who types its name, after 30 days, unless an owner cancels', async () => {
    expect(await code(run(shop.tenant, shop.owner, 'workspace.requestDeletion', { confirmName: 'Corner Shop' }))).toBe('FORBIDDEN');
    expect(await code(run(shop.tenant, shop.clerk, 'workspace.requestDeletion', { confirmName: 'corner shop' }))).toBe('VALIDATION_FAILED');
    const before = mail.sent.length;
    const r = await run<{ deletion: { dueAt: string } }>(shop.tenant, shop.clerk, 'workspace.requestDeletion', {
      confirmName: 'Corner Shop',
    });
    expect(r.deletion.dueAt).toBe(new Date(clock.now().getTime() + 30 * 86_400_000).toISOString());
    expect(mail.sent.slice(before).map((m) => m.subject)).toEqual([`Corner Shop will be deleted on ${r.deletion.dueAt.slice(0, 10)}`]);
    expect((await p.console.client(support, shop.tenant)).client.closing?.dueAt).toBe(r.deletion.dueAt);
    await run(shop.tenant, shop.clerk, 'workspace.cancelDeletion');
    expect(await run(shop.tenant, shop.owner, 'workspace.deletion')).toEqual({ deletion: null });
    expect(await p.lifecycle.purgeDue()).toEqual([]);
  });

  it('when the wait ends, deletes the workspace and its rows, keeping its name for the staff log', async () => {
    await run(shop.tenant, shop.clerk, 'workspace.requestDeletion', { confirmName: 'Corner Shop' });
    clock.advance(29 * 86_400_000);
    expect(await p.lifecycle.purgeDue()).toEqual([]);
    clock.advance(2 * 86_400_000);
    expect(await p.lifecycle.purgeDue()).toEqual([shop.tenant]);
    const rows = await t.db.owner.query<{ name: string; purged_at: Date | null }>('SELECT name, purged_at FROM ew.tenants WHERE id = $1', [
      shop.tenant,
    ]);
    expect(rows.rows[0]?.name).toBe('Corner Shop');
    expect(rows.rows[0]?.purged_at).not.toBeNull();
    expect((await t.db.owner.query('SELECT 1 FROM ew.memberships WHERE tenant_id = $1', [shop.tenant])).rowCount).toBe(0);
    expect((await t.db.owner.query('SELECT 1 FROM ew.audit_log WHERE tenant_id = $1', [shop.tenant])).rowCount).toBe(0);
    expect((await t.db.owner.query('SELECT 1 FROM pg_namespace WHERE nspname = $1', [`t_${shop.tenant.replace(/-/g, '')}`])).rowCount).toBe(
      0,
    );
    expect(await p.identity.workspaces(shop.clerk)).toHaveLength(1);
    expect((await p.console.clients(support, 'Corner')).length).toBe(0);
    const log = await p.console.log(owner, { tenantId: shop.tenant });
    expect(log[0]).toMatchObject({ action: 'workspace.delete', staffName: null, targetName: 'Corner Shop' });
    expect(await p.staff.log.verify()).toMatchObject({ ok: true });
  });
});
