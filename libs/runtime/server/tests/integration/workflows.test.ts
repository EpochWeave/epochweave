/**
 * Workflows end to end on real Postgres, OpenFGA (EW_TEST_OPENFGA_URL) and the logic engine:
 * record events start runs exactly once, runs wait for approvals and time, survive a lost step
 * log, stop loops, and never do more than the person who caused them.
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
const clock = new FixedClock(new Date('2026-12-23T08:00:00Z'));
let t: TestDatabase;
let p: Platform;
let tenant: string;
let owner: string;

const ctxOf = (id: string): CommandContext => {
  const actor: Actor = { type: 'user', id };
  return { tenantId: tenant, actor, access: p.access.for(tenant, actor) };
};
const run = (who: string, command: string, input: unknown): Promise<unknown> => p.bus.execute(ctxOf(who), command, input);
async function code(x: Promise<unknown>): Promise<string> {
  try {
    await x;
    return 'OK';
  } catch (e) {
    return (e as { code?: string }).code ?? 'ERR';
  }
}
/** Deliver events and run due workflows until nothing is left to do. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const r = await p.events.relay();
    const w = await p.workflows.tick();
    if (r.published + r.handled === 0 && w.ran === 0) return;
  }
}
async function member(email: string, role: string): Promise<string> {
  const inv = (await run(owner, 'members.invite', { email, role })) as { token: string };
  const s = await p.identity.signUp({ email, password: PASS, displayName: email, workspaceName: email });
  await p.identity.acceptInvitation(inv.token, s.session.user);
  await p.access.flush();
  return s.session.user.id;
}
const def = (id: string, type: string, props: Record<string, unknown>) => ({ op: 'upsertEntry', entry: { op: 'define', id, type, props } });
const field = (object: string, key: string, type: string, extra: Record<string, unknown> = {}) =>
  def(`field:${object}.${key}`, 'field', { object, key, type, label: key, ...extra });
const kes = (amount: string) => ({ amount, currency: 'KES' });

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
      storeName: `ew-wf-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
  });
  const s = await p.identity.signUp({ email: 'owner@wf.test', password: PASS, displayName: 'Owner', workspaceName: 'WF' });
  tenant = s.tenantId;
  owner = s.session.user.id;
  await p.access.flush();

  await run(owner, 'metadata.apply', {
    expectedVersion: 0,
    changeSet: {
      title: 'Purchasing',
      source: 'ai',
      ops: [
        def('object:custom.request', 'object', { key: 'custom.request', labelSingular: 'Request', labelPlural: 'Requests' }),
        field('custom.request', 'title', 'text'),
        field('custom.request', 'amount', 'money'),
        field('custom.request', 'note', 'longText'),
        def('object:custom.task', 'object', { key: 'custom.task', labelSingular: 'Task', labelPlural: 'Tasks' }),
        field('custom.task', 'title', 'text'),
        field('custom.task', 'due', 'date'),
        field('custom.task', 'request', 'relation', { target: 'custom.request' }),
        def('workflow:custom.bigRequests', 'workflow', {
          name: 'Approve big requests',
          trigger: {
            type: 'recordEvent',
            object: 'custom.request',
            event: 'created',
            condition: 'record.amount > MONEY(1000, CURRENCY(record.amount))',
          },
          steps: [
            {
              id: 'ok',
              type: 'approval',
              title: 'Approve a purchase',
              assignees: { roles: ['approver'] },
              timeout: 'P2D',
              onTimeout: 'continue',
            },
            {
              id: 'decide',
              type: 'branch',
              branches: [
                {
                  when: 'ok.decision = "approved"',
                  steps: [
                    {
                      id: 'todo',
                      type: 'recordCreate',
                      object: 'custom.task',
                      values: {
                        title: { $formula: '"Buy " & record.title' },
                        due: { $formula: 'ADDDAYS(today, 7)' },
                        request: { $formula: 'record.id' },
                      },
                    },
                    { id: 'cool', type: 'delay', for: 'PT1H' },
                    {
                      id: 'open',
                      type: 'recordFind',
                      object: 'custom.task',
                      filter: [{ field: 'request', op: 'eq', value: { $formula: 'record.id' } }],
                    },
                    {
                      id: 'each',
                      type: 'iterator',
                      over: { $formula: 'open' },
                      steps: [
                        {
                          id: 'mark',
                          type: 'recordUpdate',
                          object: 'custom.task',
                          record: { $formula: 'item.id' },
                          values: { title: { $formula: 'item.title & " (ordered)"' } },
                        },
                      ],
                    },
                  ],
                },
              ],
              otherwise: [
                {
                  id: 'note',
                  type: 'recordUpdate',
                  object: 'custom.request',
                  record: { $formula: 'record.id' },
                  values: { note: { $formula: '"Not approved: " & ok.decision' } },
                },
              ],
            },
          ],
        }),
      ],
    },
  });
  await run(owner, 'roles.define', {
    role: { key: 'approver', label: 'Approver', grants: { objects: { '*': { read: 'all', update: 'all' } } } },
  });
  await run(owner, 'roles.define', {
    role: { key: 'requester', label: 'Requester', grants: { objects: { 'custom.request': { read: 'own', create: true, update: 'own' } } } },
  });
});
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('workflows', () => {
  it('a big request waits for approval, then creates, waits an hour and updates in a loop', async () => {
    const approver = await member('approver@wf.test', 'approver');
    const req = (await run(owner, 'records.create', { object: 'custom.request', values: { title: 'Chairs', amount: kes('5000') } })) as {
      id: string;
    };
    await run(owner, 'records.create', { object: 'custom.request', values: { title: 'Pens', amount: kes('20') } });
    await settle();

    const [r] = (await run(owner, 'workflows.runs', {})) as { id: string; status: string }[];
    expect((await run(owner, 'workflows.runs', {})) as unknown[]).toHaveLength(1); // the small one did not start
    expect(r?.status).toBe('waiting');
    expect(await run(owner, 'workflows.tasks', {})).toEqual([]); // the owner is not an approver
    const [task] = (await run(approver, 'workflows.tasks', {})) as { id: string; title: string }[];
    expect(task?.title).toBe('Approve a purchase');
    expect(await code(run(approver, 'workflows.answer', { taskId: task?.id }))).toBe('VALIDATION_FAILED');
    await run(approver, 'workflows.answer', { taskId: task?.id, decision: 'approved', comment: 'Fine' });
    expect(await code(run(approver, 'workflows.answer', { taskId: task?.id, decision: 'rejected' }))).toBe('CONFLICT');
    await settle();

    expect(((await run(owner, 'workflows.run', { runId: r?.id })) as { status: string; wakeAt: string }).status).toBe('waiting'); // the hour
    clock.advance(2 * 3_600_000);
    await settle();
    const done = (await run(owner, 'workflows.run', { runId: r?.id })) as { status: string; steps: { path: string }[] };
    expect(done.status).toBe('completed');
    expect(done.steps.map((s) => s.path)).toEqual(
      expect.arrayContaining([
        'ok',
        'decide#choice',
        'decide/0/todo',
        'decide/0/cool',
        'decide/0/open',
        'decide/0/each#items',
        'decide/0/each[0]/mark',
        'decide/0/each',
        'decide',
      ]),
    );
    const tasks = (await run(owner, 'records.list', { object: 'custom.task' })) as {
      records: { values: Record<string, unknown>; createdBy: Actor }[];
    };
    expect(tasks.records).toHaveLength(1);
    expect(tasks.records[0]?.values).toMatchObject({ title: 'Buy Chairs (ordered)', due: '2026-12-30', request: req.id });
    // The change is the owner's, made through this workflow run.
    expect(tasks.records[0]?.createdBy).toMatchObject({
      type: 'user',
      id: owner,
      via: { workflow: 'workflow:custom.bigRequests', run: r?.id, depth: 1 },
    });
  });

  it('replaying a step whose log entry was lost does not create the record twice', async () => {
    const [r] = (await run(owner, 'workflows.runs', { status: 'completed' })) as { id: string }[];
    await t.db.owner.query("DELETE FROM ew.workflow_journal WHERE run_id = $1 AND path LIKE 'decide/0/%'", [r?.id]);
    await t.db.owner.query("DELETE FROM ew.workflow_journal WHERE run_id = $1 AND path = 'decide'", [r?.id]);
    await t.db.owner.query("UPDATE ew.workflow_runs SET status = 'running', finished_at = NULL WHERE id = $1", [r?.id]);
    await settle();
    clock.advance(2 * 3_600_000);
    await settle();
    expect(((await run(owner, 'workflows.run', { runId: r?.id })) as { status: string }).status).toBe('completed');
    expect(((await run(owner, 'records.list', { object: 'custom.task' })) as { records: unknown[] }).records).toHaveLength(1);
  });

  it('when nobody answers in time the run goes on with "expired"', async () => {
    const req = (await run(owner, 'records.create', { object: 'custom.request', values: { title: 'Desk', amount: kes('9000') } })) as {
      id: string;
    };
    await settle();
    clock.advance(3 * 86_400_000);
    await settle();
    const r = (await run(owner, 'records.get', { object: 'custom.request', id: req.id })) as { values: { note: string } };
    expect(r.values.note).toBe('Not approved: expired');
  });

  it('a run does only what the person who caused it may do', async () => {
    const requester = await member('requester@wf.test', 'requester');
    await run(requester, 'records.create', { object: 'custom.request', values: { title: 'Car', amount: kes('80000') } });
    await settle();
    const approver = (await p.identity.members(tenant)).find((m) => m.role === 'approver')?.user.id ?? '';
    const [task] = (await run(approver, 'workflows.tasks', {})) as { id: string }[];
    await run(approver, 'workflows.answer', { taskId: task?.id, decision: 'approved' });
    await settle();
    const [failed] = (await run(owner, 'workflows.runs', { status: 'failed' })) as { error: { step: string; code: string } }[];
    expect(failed?.error).toMatchObject({ step: 'decide/0/todo', code: 'FORBIDDEN' });
    // People see their own runs only.
    expect(((await run(requester, 'workflows.runs', {})) as unknown[]).length).toBe(1);
  });

  it('workflows that start each other stop at the depth limit', async () => {
    const history = (await run(owner, 'metadata.history', {})) as { version: number }[];
    await run(owner, 'metadata.apply', {
      expectedVersion: Math.max(...history.map((h) => h.version)),
      changeSet: {
        title: 'Echo',
        source: 'user',
        ops: [
          def('workflow:custom.echo', 'workflow', {
            name: 'Echo',
            trigger: { type: 'recordEvent', object: 'custom.task', event: 'created', condition: 'record.title = "echo"' },
            steps: [{ id: 'again', type: 'recordCreate', object: 'custom.task', values: { title: 'echo' } }],
          }),
        ],
      },
    });
    await run(owner, 'records.create', { object: 'custom.task', values: { title: 'echo' } });
    await settle();
    const echo = (await run(owner, 'workflows.runs', { workflow: 'workflow:custom.echo' })) as {
      status: string;
      depth: number;
      error?: { code: string };
    }[];
    expect(echo.filter((x) => x.status === 'completed')).toHaveLength(5);
    expect(echo.find((x) => x.status === 'failed')).toMatchObject({ depth: 6, error: { code: 'LIMIT' } });
  });

  it('only manual workflows start by hand', async () => {
    expect(await code(run(owner, 'workflows.start', { workflow: 'workflow:custom.echo' }))).toBe('VALIDATION_FAILED');
    expect(await code(run(owner, 'workflows.start', { workflow: 'workflow:custom.nope' }))).toBe('NOT_FOUND');
  });
});
