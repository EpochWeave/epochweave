/**
 * Workflows end to end on real Postgres, OpenFGA (EW_TEST_OPENFGA_URL) and the logic engine:
 * record events start runs exactly once, runs wait for approvals and time, survive a lost step
 * log, stop loops, and never do more than the person who caused them.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
        field('custom.task', 'cost', 'money'),
        def('workflow:custom.costs', 'workflow', {
          name: 'Write the cost of each request',
          trigger: { type: 'manual' },
          steps: [
            {
              id: 'costs',
              type: 'recordGroups',
              object: 'custom.task',
              groupBy: [
                { field: 'request', as: 'request' },
                { field: 'request.title', as: 'requestTitle' },
              ],
              sums: ['cost'],
              filter: [{ field: 'cost', op: 'isNull', value: false }],
              limit: 2,
            },
            {
              id: 'each',
              type: 'iterator',
              over: { $formula: 'costs' },
              steps: [
                {
                  id: 'write',
                  type: 'recordUpdate',
                  object: 'custom.request',
                  record: { $formula: 'item.request' },
                  values: { note: { $formula: 'item.requestTitle & ": " & TEXT(item.count) & " tasks, " & TEXT(AMOUNT(item.cost))' } },
                },
              ],
            },
          ],
        }),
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
    // The run inspector (ADR 0041): the workflow as it ran, and each step's input, output and timing.
    const inspected = (await run(owner, 'workflows.run', { runId: r?.id })) as {
      definition: { name: string };
      steps: { path: string; status: string; input?: unknown; output: unknown; startedAt?: string }[];
    };
    expect(inspected.definition.name).toBe('Approve big requests');
    const entry = (path: string) => inspected.steps.find((x) => x.path === path);
    expect(entry('ok')).toMatchObject({ status: 'done', input: { title: 'Approve a purchase' }, output: { decision: 'approved' } });
    expect(entry('decide/0/todo')).toMatchObject({
      status: 'done',
      input: { object: 'custom.task', values: { title: 'Buy Chairs', due: '2026-12-30', request: req.id } },
    });
    expect(entry('decide/0/cool')?.input).toEqual({ until: expect.any(String) as string });
    expect(entry('decide/0/each[0]/mark')).toMatchObject({ input: { object: 'custom.task', values: { title: 'Buy Chairs (ordered)' } } });
    expect(entry('decide/0/each[0]/mark')?.startedAt).toEqual(expect.any(String));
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
    // People see their own runs only, however many others ran since; each says who and what it was about.
    await run(owner, 'records.create', { object: 'custom.request', values: { title: 'Later one', amount: kes('80000') } });
    await settle();
    expect(await run(requester, 'workflows.runs', { limit: 1 })).toMatchObject([
      { startedBy: { id: requester, name: 'requester@wf.test' }, about: { object: 'custom.request', label: 'Car' } },
    ]);
  });

  it('says how each workflow is doing, to those who manage workflows', async () => {
    type Row = { workflow: string; runs: number; failed: number; last?: { status: string; startedAt: string } };
    const read = async (): Promise<Map<string, Row>> =>
      new Map(((await run(owner, 'workflows.activity', {})) as Row[]).map((r) => [r.workflow, r]));
    const all = (await run(owner, 'workflows.runs', { limit: 500 })) as { workflow: string; status: string; startedAt: string }[];
    const before = await read();
    for (const [workflow, row] of before) {
      const mine = all.filter((r) => r.workflow === workflow);
      expect(row).toMatchObject({ runs: mine.length, failed: mine.filter((r) => r.status === 'failed').length });
      expect(row.last?.startedAt).toBe(mine[0]?.startedAt);
    }
    expect([...before.values()].some((r) => r.failed > 0)).toBe(true);
    expect([...before.values()].some((r) => r.last === undefined && r.runs === 0)).toBe(true);
    // Counts cover 30 days; the last run stays known after that.
    await t.db.owner.query("UPDATE ew.workflow_runs SET started_at = started_at - interval '31 days' WHERE tenant_id = $1", [tenant]);
    const later = await read();
    await t.db.owner.query("UPDATE ew.workflow_runs SET started_at = started_at + interval '31 days' WHERE tenant_id = $1", [tenant]);
    for (const [workflow, row] of later) {
      expect(row.runs).toBe(0);
      expect(row.last === undefined).toBe(before.get(workflow)?.last === undefined);
    }
    const requester = (await p.identity.members(tenant)).find((m) => m.role === 'requester')?.user.id ?? '';
    expect(await code(run(requester, 'workflows.activity', {}))).toBe('FORBIDDEN');
  });

  it('reads records that hold photos, files and structured data, in conditions and in steps', async () => {
    const history = (await run(owner, 'metadata.history', {})) as { version: number }[];
    await run(owner, 'metadata.apply', {
      expectedVersion: Math.max(...history.map((h) => h.version)),
      changeSet: {
        title: 'Costs with receipts',
        source: 'user',
        ops: [
          def('object:custom.cost', 'object', { key: 'custom.cost', labelSingular: 'Cost', labelPlural: 'Costs' }),
          field('custom.cost', 'title', 'text'),
          field('custom.cost', 'copyOf', 'text'),
          field('custom.cost', 'receipt', 'image'),
          field('custom.cost', 'papers', 'file'),
          field('custom.cost', 'raw', 'json'),
          def('workflow:custom.copyCost', 'workflow', {
            name: 'Copy a cost',
            trigger: { type: 'recordEvent', object: 'custom.cost', event: 'created', condition: 'ISBLANK(record.copyOf)' },
            steps: [
              {
                id: 'same',
                type: 'recordFind',
                object: 'custom.cost',
                filter: [{ field: 'title', op: 'eq', value: { $formula: 'record.title' } }],
              },
              {
                id: 'each',
                type: 'iterator',
                over: { $formula: 'same' },
                steps: [
                  {
                    id: 'copy',
                    type: 'recordCreate',
                    object: 'custom.cost',
                    values: { title: 'Copy', copyOf: { $formula: 'item.title' } },
                  },
                ],
              },
            ],
          }),
        ],
      },
    });
    await run(owner, 'records.create', { object: 'custom.cost', values: { title: 'Soap', raw: { litres: 20 } } });
    await settle();
    const { records } = (await run(owner, 'records.list', { object: 'custom.cost' })) as { records: { values: Record<string, unknown> }[] };
    expect(records.map((r) => r.values['copyOf']).filter(Boolean)).toEqual(['Soap']);
  });

  it('a step that meets someone else saving the same record looks again, and loses neither change', async () => {
    const history = (await run(owner, 'metadata.history', {})) as { version: number }[];
    const text = (key: string) => field('custom.dish', key, 'text');
    await run(owner, 'metadata.apply', {
      expectedVersion: Math.max(...history.map((h) => h.version)),
      changeSet: {
        title: 'Dishes',
        source: 'user',
        ops: [
          def('object:custom.dish', 'object', { key: 'custom.dish', labelSingular: 'Dish', labelPlural: 'Dishes' }),
          ...['title', 'note', 'stamp'].map(text),
          def('workflow:custom.stamp', 'workflow', {
            name: 'Stamp a dish',
            trigger: { type: 'recordEvent', object: 'custom.dish', event: 'created' },
            steps: [
              { id: 'stamp', type: 'recordUpdate', object: 'custom.dish', record: { $formula: 'record.id' }, values: { stamp: 'done' } },
            ],
          }),
        ],
      },
    });
    const dish = (await run(owner, 'records.create', { object: 'custom.dish', values: { title: 'Pilau' } })) as { id: string };
    const execute = p.bus.execute.bind(p.bus);
    let met = 0;
    const spy = vi.spyOn(p.bus, 'execute').mockImplementation(async (ctx, command, input) => {
      const i = input as { id: string; version: number; values: Record<string, unknown> };
      if (command === 'records.update' && 'stamp' in i.values && met < 2) {
        met += 1;
        await execute(ctxOf(owner), command, { ...i, object: 'custom.dish', values: { note: `Change ${String(met)}` } });
      }
      return execute(ctx, command, input);
    });
    await settle();
    spy.mockRestore();
    const saved = (await run(owner, 'records.get', { object: 'custom.dish', id: dish.id })) as { values: Record<string, unknown> };
    expect(met).toBe(2);
    expect(saved.values).toMatchObject({ note: 'Change 2', stamp: 'done' });
    const [r] = (await run(owner, 'workflows.runs', { workflow: 'workflow:custom.stamp' })) as { status: string }[];
    expect(r?.status).toBe('completed');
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

  it('a recordGroups step gives later steps exact totals per group, and fails rather than act on a cut list', async () => {
    const req = (title: string) =>
      run(owner, 'records.create', { object: 'custom.request', values: { title, amount: kes('10.00') } }) as Promise<{ id: string }>;
    const task = (request: string, cost: string) =>
      run(owner, 'records.create', { object: 'custom.task', values: { title: 'Part', request, cost: kes(cost) } });
    const finish = async () => {
      const { runId } = (await run(owner, 'workflows.start', { workflow: 'workflow:custom.costs' })) as { runId: string };
      await settle();
      return run(owner, 'workflows.run', { runId }) as Promise<{ status: string; error?: { message?: string } }>;
    };
    const note = async (id: string) =>
      ((await run(owner, 'records.get', { object: 'custom.request', id })) as { values: { note?: string } }).values.note;
    const pens = await req('Pens');
    const desks = await req('Desks');
    await task(pens.id, '0.10');
    await task(pens.id, '0.20');
    await task(desks.id, '15000.05');
    expect((await finish()).status).toBe('completed');
    expect(await note(pens.id)).toBe('Pens: 2 tasks, 0.3');
    expect(await note(desks.id)).toBe('Desks: 1 tasks, 15000.05');

    const chairs = await req('Chairs');
    await task(chairs.id, '1.00');
    const r = await finish();
    expect(r.status).toBe('failed');
    expect(r.error?.message).toMatch(/more than 2 groups/);
    // The failed step keeps what it was given and why it failed.
    const failed = (r as unknown as { steps: { path: string; status: string; input?: unknown; error?: unknown }[] }).steps.find(
      (x) => x.path === 'costs',
    );
    expect(failed).toMatchObject({
      status: 'failed',
      input: { object: 'custom.task', groupBy: ['request', 'request.title'], sums: ['cost'], limit: 2 },
      error: { code: 'VALIDATION_FAILED', message: expect.stringMatching(/more than 2 groups/) as string },
    });
    expect(await note(chairs.id)).toBeNull();
  });

  it('only manual workflows start by hand', async () => {
    expect(await code(run(owner, 'workflows.start', { workflow: 'workflow:custom.echo' }))).toBe('VALIDATION_FAILED');
    expect(await code(run(owner, 'workflows.start', { workflow: 'workflow:custom.nope' }))).toBe('NOT_FOUND');
  });
});
