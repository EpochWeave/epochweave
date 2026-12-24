/**
 * Module event contracts end to end: a partner module's own workflow publishes a typed event, and
 * a workspace workflow starts from it. Only the declaring module may publish its events, and only
 * declared events can be listened to. Real Postgres, OpenFGA and logic engine.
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
const clock = new FixedClock(new Date('2026-12-24T08:00:00Z'));
let t: TestDatabase;
let p: Platform;
let tenant: string;
let owner: string;
let version = 0;

const ctx = (): CommandContext => {
  const actor: Actor = { type: 'user', id: owner };
  return { tenantId: tenant, actor, access: p.access.for(tenant, actor) };
};
const run = (command: string, input: unknown): Promise<unknown> => p.bus.execute(ctx(), command, input);
async function failure(x: Promise<unknown>): Promise<{ code?: string; message?: string; details?: unknown }> {
  try {
    await x;
    return {};
  } catch (e) {
    return e as { code?: string; message?: string; details?: unknown };
  }
}
const def = (id: string, type: string, props: Record<string, unknown>) => ({ op: 'upsertEntry', entry: { op: 'define', id, type, props } });
async function apply(title: string, ops: unknown[]): Promise<void> {
  const r = (await run('metadata.apply', { expectedVersion: version, changeSet: { title, source: 'user', ops } })) as { version: number };
  version = r.version;
}
function messages(f: { message?: string; details?: unknown }): string[] {
  const d = f.details as { issues?: { message: string }[]; report?: { issues?: { message: string }[] } } | undefined;
  const issues = d?.issues ?? d?.report?.issues;
  if (!issues) throw new Error(`Unexpected failure: ${String(f.message)} ${JSON.stringify(f.details)}`);
  return issues.map((i) => i.message);
}
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const r = await p.events.relay();
    const w = await p.workflows.tick();
    if (r.published + r.handled === 0 && w.ran === 0) return;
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
      storeName: `ew-mev-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
  });
  const s = await p.identity.signUp({ email: 'owner@mev.test', password: PASS, displayName: 'Owner', workspaceName: 'Events' });
  tenant = s.tenantId;
  owner = s.session.user.id;
  await p.access.flush();
  await apply('Orders and follow-ups', [
    { op: 'installModule', module: 'fixture-events', version: '1.0.0' },
    def('object:custom.followUp', 'object', { key: 'custom.followUp', labelSingular: 'Follow-up', labelPlural: 'Follow-ups' }),
    def('field:custom.followUp.title', 'field', { object: 'custom.followUp', key: 'title', type: 'text', label: 'Title', required: true }),
    def('field:custom.followUp.amount', 'field', { object: 'custom.followUp', key: 'amount', type: 'money', label: 'Amount' }),
    def('field:custom.followUp.due', 'field', { object: 'custom.followUp', key: 'due', type: 'date', label: 'Due' }),
    def('workflow:custom.followUpOrders', 'workflow', {
      name: 'Follow up big orders',
      trigger: { type: 'moduleEvent', event: 'fixture-events.orderPlaced@1', condition: 'AMOUNT(event.total) >= 1000' },
      steps: [
        {
          id: 'note',
          type: 'recordCreate',
          object: 'custom.followUp',
          values: {
            title: { $formula: '"Call about " & event.reference' },
            amount: { $formula: 'event.total' },
            due: { $formula: 'event.placedOn' },
          },
        },
      ],
    }),
  ]);
}, 120_000);

afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('module events', () => {
  it("a module's workflow publishes its event and the workspace's workflow starts from it", async () => {
    await run('records.create', {
      object: 'fixtureevents.order',
      values: { reference: 'A-1', total: { amount: '2500', currency: 'KES' } },
    });
    await run('records.create', { object: 'fixtureevents.order', values: { reference: 'A-2', total: { amount: '40', currency: 'KES' } } });
    await settle();
    const list = (await run('records.list', { object: 'custom.followUp' })) as { records: { values: Record<string, unknown> }[] };
    expect(list.records.map((r) => r.values)).toEqual([
      expect.objectContaining({ title: 'Call about A-1', amount: { amount: '2500', currency: 'KES' }, due: '2026-12-24' }),
    ]);
    const announced = (await run('workflows.runs', { workflow: 'workflow:fixtureevents.announce' })) as { status: string }[];
    expect(announced.map((r) => r.status)).toEqual(['completed', 'completed']);
  });

  it("the workspace cannot publish a module's event, nor listen to one no module declares", async () => {
    const forged = await failure(
      apply('Forge', [
        def('workflow:custom.forge', 'workflow', {
          name: 'Forge',
          trigger: { type: 'manual' },
          steps: [{ id: 'fake', type: 'publishEvent', event: 'fixture-events.orderPlaced@1', payload: { reference: 'X' } }],
        }),
      ]),
    );
    expect(messages(forged)).toContain(
      'workflow:custom.forge: step fake publishes "fixture-events.orderPlaced@1": only workflows of fixture-events may publish its events',
    );
    const unknown = await failure(
      apply('Unknown', [
        def('workflow:custom.deaf', 'workflow', {
          name: 'Deaf',
          trigger: { type: 'moduleEvent', event: 'fixture-events.orderShipped@1' },
          steps: [{ id: 'n', type: 'recordCreate', object: 'custom.followUp', values: { title: 'x' } }],
        }),
      ]),
    );
    expect(messages(unknown)).toContain(
      'workflow:custom.deaf: the trigger listens to "fixture-events.orderShipped@1", which no installed module publishes',
    );
    const mistyped = await failure(
      apply('Mistyped', [
        def('workflow:custom.mistyped', 'workflow', {
          name: 'Mistyped',
          trigger: { type: 'moduleEvent', event: 'fixture-events.orderPlaced@1', condition: 'event.reference > 3' },
          steps: [{ id: 'n', type: 'recordCreate', object: 'custom.followUp', values: { title: 'x' } }],
        }),
      ]),
    );
    expect(messages(mistyped).some((m) => m.startsWith('workflow:custom.mistyped: trigger.condition'))).toBe(true);
  });

  it('uninstalling a module archives its records; installing it again brings them back', async () => {
    // A workspace of its own, so no workflow here listens to the module's events.
    const other = await p.identity.signUp({ email: 'second@mev.test', password: PASS, displayName: 'Second', workspaceName: 'Second' });
    await p.access.flush();
    const actor: Actor = { type: 'user', id: other.session.user.id };
    const ctx2: CommandContext = { tenantId: other.tenantId, actor, access: p.access.for(other.tenantId, actor) };
    const run2 = (command: string, input: unknown): Promise<unknown> => p.bus.execute(ctx2, command, input);
    let v = 0;
    const apply2 = async (title: string, ops: unknown[]): Promise<void> => {
      v = ((await run2('metadata.apply', { expectedVersion: v, changeSet: { title, source: 'user', ops } })) as { version: number })
        .version;
    };
    await apply2('Install', [{ op: 'installModule', module: 'fixture-events', version: '1.0.0' }]);
    await run2('records.create', { object: 'fixtureevents.order', values: { reference: 'KEEP-1' } });
    // No approval asked: nothing is deleted.
    await apply2('Uninstall', [{ op: 'uninstallModule', module: 'fixture-events' }]);
    expect((await failure(run2('records.list', { object: 'fixtureevents.order' }))).code).toBe('NOT_FOUND');
    await apply2('Install again', [{ op: 'installModule', module: 'fixture-events', version: '1.0.0' }]);
    const back = (await run2('records.list', { object: 'fixtureevents.order' })) as { records: { values: { reference: string } }[] };
    expect(back.records.map((r) => r.values.reference)).toEqual(['KEEP-1']);
  });
});
