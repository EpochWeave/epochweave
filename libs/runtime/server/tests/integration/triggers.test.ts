/**
 * Schedule and webhook triggers end to end: they follow metadata changes and the workspace time
 * zone, fire once per due time (also after downtime), verify signatures and deliveries, and run as
 * the person who last saved the workflow.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext } from '@ew/platform/commands';
import { SecretBox } from '@ew/platform/secrets';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '../../src';

const PASS = 'a long and memorable passphrase';
const clock = new FixedClock(new Date('2026-12-23T08:00:00Z')); // 11:00 in Nairobi
let t: TestDatabase;
let p: Platform;
let tenant: string;
let owner: string;

const ctxOf = (id: string): CommandContext => {
  const actor: Actor = { type: 'user', id };
  return { tenantId: tenant, actor, access: p.access.for(tenant, actor) };
};
const run = (who: string, command: string, input: unknown): Promise<unknown> => p.bus.execute(ctxOf(who), command, input);
const def = (id: string, type: string, props: Record<string, unknown>) => ({ op: 'upsertEntry', entry: { op: 'define', id, type, props } });
async function apply(who: string, ops: unknown[]): Promise<void> {
  const history = (await run(who, 'metadata.history', {})) as { version: number }[];
  await run(who, 'metadata.apply', {
    expectedVersion: Math.max(0, ...history.map((h) => h.version)),
    changeSet: { title: 'change', source: 'user', ops },
  });
}
async function code(x: Promise<unknown>): Promise<string> {
  try {
    await x;
    return 'OK';
  } catch (e) {
    return (e as { code?: string }).code ?? 'ERR';
  }
}
const sign = (secret: string, ts: string, body: string): string =>
  `sha256=${createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')}`;
const schedule = async (): Promise<{ next_at: Date; run_as: Actor; time_zone: string } | undefined> =>
  (
    await t.db.owner.query<{ next_at: Date; run_as: Actor; time_zone: string }>(
      "SELECT next_at, run_as, time_zone FROM ew.workflow_schedules WHERE workflow = 'workflow:custom.digest'",
    )
  ).rows[0];
const notes = async (): Promise<{ values: { title: string }; createdBy: Actor }[]> =>
  (
    (await run(owner, 'records.list', { object: 'custom.note', sort: [{ field: 'title', direction: 'asc' }] })) as {
      records: { values: { title: string }; createdBy: Actor }[];
    }
  ).records;

const digest = (cron: string) =>
  def('workflow:custom.digest', 'workflow', {
    name: 'Daily digest',
    trigger: { type: 'schedule', cron },
    steps: [{ id: 'note', type: 'recordCreate', object: 'custom.note', values: { title: { $formula: '"Digest " & scheduledAt' } } }],
  });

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
      storeName: `ew-trig-test-${randomBytes(6).toString('hex')}`,
    },
    secrets: new SecretBox({ k1: randomBytes(32).toString('base64') }, 'k1'),
    clock,
  });
  const s = await p.identity.signUp({ email: 'owner@trig.test', password: PASS, displayName: 'Owner', workspaceName: 'Trig' });
  tenant = s.tenantId;
  owner = s.session.user.id;
  await p.access.flush();
  expect(await run(owner, 'workspace.setTimeZone', { timeZone: 'Africa/Nairobi' })).toMatchObject({
    name: 'Trig',
    timeZone: 'Africa/Nairobi',
    locale: { timeZone: 'Africa/Nairobi' },
  });
  expect(await code(run(owner, 'workspace.setTimeZone', { timeZone: 'Nairobi' }))).toBe('VALIDATION_FAILED');
  await apply(owner, [
    def('object:custom.note', 'object', { key: 'custom.note', labelSingular: 'Note', labelPlural: 'Notes' }),
    def('field:custom.note.title', 'field', { object: 'custom.note', key: 'title', type: 'text', label: 'Title' }),
    digest('0 8 * * *'),
    def('workflow:custom.orders', 'workflow', {
      name: 'Orders from the shop',
      trigger: { type: 'webhook', path: 'orders', fields: { ref: 'text', total: 'number' } },
      steps: [
        {
          id: 'note',
          type: 'recordCreate',
          object: 'custom.note',
          values: { title: { $formula: '"Order " & payload.ref & " " & TEXT(payload.total)' } },
        },
      ],
    }),
  ]);
});
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('schedules', () => {
  it('fire at the next time in the workspace time zone, as the person who saved the workflow', async () => {
    expect((await schedule())?.next_at.toISOString()).toBe('2026-12-24T05:00:00.000Z'); // 08:00 in Nairobi
    expect(await p.triggers.fire()).toBe(0);
    clock.set(new Date('2026-12-24T05:00:30Z'));
    expect(await p.triggers.fire()).toBe(1);
    await p.workflows.tick();
    const [n] = await notes();
    expect(n?.values.title).toBe('Digest 2026-12-24T05:00:00.000Z');
    expect(n?.createdBy).toMatchObject({ type: 'user', id: owner, via: { workflow: 'workflow:custom.digest' } });
    expect((await schedule())?.next_at.toISOString()).toBe('2026-12-25T05:00:00.000Z');
  });

  it('missed times during downtime fire once, not once each', async () => {
    clock.set(new Date('2026-12-28T06:00:00Z'));
    expect(await p.triggers.fire()).toBe(1);
    expect(await p.triggers.fire()).toBe(0);
    expect((await schedule())?.next_at.toISOString()).toBe('2026-12-29T05:00:00.000Z');
  });

  it('follow the time zone, edits (and who made them) and removal', async () => {
    await run(owner, 'workspace.setTimeZone', { timeZone: 'UTC' });
    expect(await schedule()).toMatchObject({ time_zone: 'UTC' });
    expect((await schedule())?.next_at.toISOString()).toBe('2026-12-28T08:00:00.000Z'); // 06:00 UTC now, so later today

    const inv = (await run(owner, 'members.invite', { email: 'admin@trig.test', role: 'admin' })) as { token: string };
    const a = await p.identity.signUp({ email: 'admin@trig.test', password: PASS, displayName: 'Admin', workspaceName: 'A' });
    await p.identity.acceptInvitation(inv.token, a.session.user);
    await p.access.flush();
    await apply(a.session.user.id, [digest('30 9 * * 1-5')]);
    expect(await schedule()).toMatchObject({ run_as: { type: 'user', id: a.session.user.id } });

    // A missed sync (the change was stored, the sync never ran) heals.
    await t.db.owner.query('DELETE FROM ew.workflow_schedules');
    await t.db.owner.query('DELETE FROM ew.workflow_trigger_sync');
    expect(await p.triggers.heal()).toBe(1);
    expect(await schedule()).toMatchObject({ run_as: { id: a.session.user.id } });

    await apply(owner, [{ op: 'removeEntry', id: 'workflow:custom.digest' }]);
    expect(await schedule()).toBeUndefined();
  });
});

describe('webhooks', () => {
  it('start a run for a signed request, once per delivery, with the declared payload', async () => {
    const { path, secret } = (await run(owner, 'workflows.webhookSecret', { workflow: 'workflow:custom.orders' })) as {
      path: string;
      secret: string;
    };
    expect(path).toBe('orders');
    expect(secret).toMatch(/^whsec_/);
    const stored = (await t.db.owner.query<{ secret: string }>('SELECT secret FROM ew.workflow_webhooks')).rows[0]?.secret;
    expect(stored).not.toContain(secret); // sealed at rest

    const body = JSON.stringify({ ref: 'A-7', total: 1250.5, ignored: true });
    const ts = String(clock.now().getTime());
    const first = await p.triggers.receive(tenant, 'orders', { timestamp: ts, signature: sign(secret, ts, body), delivery: 'd-1' }, body);
    const again = await p.triggers.receive(tenant, 'orders', { timestamp: ts, signature: sign(secret, ts, body), delivery: 'd-1' }, body);
    expect(again).toEqual({ runId: first.runId, duplicate: true });
    await p.workflows.tick();
    expect((await notes()).map((n) => n.values.title)).toContain('Order A-7 1250.5');
  });

  it('refuse bad signatures, stale timestamps, wrong payloads and rotated secrets', async () => {
    const { secret } = (await run(owner, 'workflows.webhookSecret', { workflow: 'workflow:custom.orders' })) as { secret: string };
    const body = JSON.stringify({ ref: 'B', total: 1 });
    const now = String(clock.now().getTime());
    const old = String(clock.now().getTime() - 10 * 60_000);
    expect(await code(p.triggers.receive(tenant, 'orders', { timestamp: now, signature: sign('wrong', now, body) }, body))).toBe(
      'UNAUTHENTICATED',
    );
    expect(await code(p.triggers.receive(tenant, 'orders', { timestamp: old, signature: sign(secret, old, body) }, body))).toBe(
      'UNAUTHENTICATED',
    );
    expect(await code(p.triggers.receive(tenant, 'orders', { timestamp: now, signature: sign(secret, now, body) }, `${body} `))).toBe(
      'UNAUTHENTICATED',
    );
    const bad = JSON.stringify({ ref: 'C', total: 'lots' });
    expect(await code(p.triggers.receive(tenant, 'orders', { timestamp: now, signature: sign(secret, now, bad) }, bad))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(p.triggers.receive(tenant, 'nope', { timestamp: now, signature: sign(secret, now, body) }, body))).toBe('NOT_FOUND');
    await run(owner, 'workflows.rotateWebhookSecret', { workflow: 'workflow:custom.orders' });
    expect(await code(p.triggers.receive(tenant, 'orders', { timestamp: now, signature: sign(secret, now, body) }, body))).toBe(
      'UNAUTHENTICATED',
    );
  });
});
