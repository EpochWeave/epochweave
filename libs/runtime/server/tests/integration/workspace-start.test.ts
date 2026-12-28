/**
 * Workspace start end to end (ADR 0036) on real Postgres, OpenFGA and the engine: the owners'
 * setup checklist, start pages, approvals with what they are about and who asked, approvals on a
 * record, notifications and their emails, module contents, and dashboards pinned from reports.
 */
import { logMailer } from '@ew/platform/identity';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext, ReportResult } from '@ew/platform/commands';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform } from '../../src';

const PASS = 'a long and memorable passphrase';
const clock = new FixedClock(new Date('2026-12-24T08:00:00Z'));
const mailer = logMailer(() => undefined);
let t: TestDatabase;
let p: Platform;
let tenant: string;
let owner: string;
let approver: string;
let requester: string;

const ctxOf = (id: string): CommandContext => {
  const actor: Actor = { type: 'user', id };
  return { tenantId: tenant, actor, access: p.access.for(tenant, actor) };
};
const run = <T = unknown>(command: string, input: unknown, as = owner): Promise<T> =>
  p.bus.execute(ctxOf(as), command, input) as Promise<T>;
async function code(x: Promise<unknown>): Promise<string> {
  try {
    await x;
    return 'OK';
  } catch (e) {
    return (e as { code?: string }).code ?? 'ERR';
  }
}
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const r = await p.events.relay();
    const w = await p.workflows.tick();
    if (r.published + r.handled === 0 && w.ran === 0) return;
  }
}
async function member(email: string, role: string, name: string): Promise<string> {
  const inv = await run<{ token: string }>('members.invite', { email, role });
  const s = await p.identity.signUp({ email, password: PASS, displayName: name, workspaceName: email });
  await p.identity.acceptInvitation(inv.token, s.session.user);
  await p.access.flush();
  return s.session.user.id;
}
const def = (id: string, type: string, props: Record<string, unknown>) => ({ op: 'upsertEntry', entry: { op: 'define', id, type, props } });
const field = (object: string, key: string, type: string, extra: Record<string, unknown> = {}) =>
  def(`field:${object}.${key}`, 'field', { object, key, type, label: key.charAt(0).toUpperCase() + key.slice(1), ...extra });
const kes = (amount: string) => ({ amount, currency: 'KES' });

interface Task {
  id: string;
  title: string;
  kind: string;
  about: { object: string; id: string; label: string } | null;
  workflow: { id: string; name: string };
  askedBy: { id: string; name: string } | null;
  decidedBy: { id: string; name: string } | null;
  canAnswer: boolean;
}
interface Notices {
  items: { id: string; kind: string; title: string; body: string; read: boolean; link: Record<string, unknown> }[];
  unread: number;
}
interface Status {
  owner: boolean;
  show: boolean;
  items: { key: string; done: boolean }[];
  done: number;
  total: number;
  confirmed: string[];
  dismissed: boolean;
}
interface Dashboard {
  id: string;
  version: number;
  props: {
    name: string;
    kind?: string;
    datasets: Record<string, unknown>;
    elements: { id: string; kind: string; dataset?: string; source?: { report: string; block: string }; width?: number }[];
  };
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
      storeName: `ew-start-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
    mailer,
    webUrl: 'https://app.example.test',
  });
  const s = await p.identity.signUp({ email: 'owner@start.test', password: PASS, displayName: 'Amina Owner', workspaceName: 'Start' });
  tenant = s.tenantId;
  owner = s.session.user.id;
  await p.access.flush();
  await run('workspace.update', { locale: { baseCurrency: 'KES' } });

  await run('metadata.apply', {
    expectedVersion: 0,
    changeSet: {
      title: 'Purchasing',
      source: 'user',
      ops: [
        def('object:custom.request', 'object', {
          key: 'custom.request',
          labelSingular: 'Request',
          labelPlural: 'Requests',
          titleField: 'title',
        }),
        field('custom.request', 'title', 'text'),
        field('custom.request', 'amount', 'money'),
        field('custom.request', 'date', 'date'),
        def('workflow:custom.approve', 'workflow', {
          name: 'Approve big requests',
          trigger: {
            type: 'recordEvent',
            object: 'custom.request',
            event: 'created',
            condition: 'record.amount > MONEY(1000, CURRENCY(record.amount))',
          },
          steps: [{ id: 'ok', type: 'approval', title: 'Approve a purchase', assignees: { roles: ['approver'] } }],
        }),
        def('report:custom.spend', 'report', {
          name: 'Spend',
          period: 'range',
          compare: 'none',
          datasets: {
            spend: {
              kind: 'groups',
              object: 'custom.request',
              date: 'date',
              dimensions: [{ id: 'month', field: 'date', bucket: 'month' }],
              measures: [
                { id: 'total', label: 'Total', op: 'sum', field: 'amount' },
                { id: 'count', label: 'Requests', op: 'count' },
              ],
              formulas: [],
              cumulative: [],
            },
          },
          elements: [
            { id: 'kpi', kind: 'kpi', dataset: 'spend', measures: ['total'] },
            { id: 'trend', kind: 'bar', dataset: 'spend', measures: ['count'] },
          ],
        }),
      ],
    },
  });
  await run('roles.define', {
    role: { key: 'approver', label: 'Approver', grants: { objects: { '*': { read: 'all', update: 'all' } } } },
  });
  await run('roles.define', {
    role: {
      key: 'requester',
      label: 'Requester',
      grants: { objects: { 'custom.request': { read: 'own', create: true, update: 'own' } } },
    },
  });
  approver = await member('approver@start.test', 'approver', 'Baraka Approver');
  requester = await member('requester@start.test', 'requester', 'Chebet Requester');
});
afterAll(async () => {
  await p.close();
  await t.drop();
});

describe('setup checklist', () => {
  it('shows owners what is left, remembers confirmed steps, and hides for every owner', async () => {
    const first = await run<Status>('setup.status', {});
    expect(first).toMatchObject({ owner: true, show: true, total: 6, dismissed: false, confirmed: [] });
    const done = (s: Status) => Object.fromEntries(s.items.map((i) => [i.key, i.done]));
    // Records were defined by hand and members joined, so modules and team already count.
    expect(done(first)).toEqual({ name: true, logo: false, place: false, money: false, modules: true, team: true });

    await run('setup.confirm', { step: 'place' });
    await run('setup.confirm', { step: 'place' }); // twice is once
    const after = await run<Status>('setup.status', {});
    expect(after.confirmed).toEqual(['place']);
    expect(done(after)['place']).toBe(true);

    // Anyone else sees nothing and cannot change it.
    expect(await run<Status>('setup.status', {}, approver)).toMatchObject({ owner: false, show: false, items: [] });
    expect(await code(run('setup.confirm', { step: 'money' }, approver))).toBe('FORBIDDEN');
    expect(await code(run('setup.dismiss', {}, approver))).toBe('FORBIDDEN');

    await run('setup.dismiss', {});
    expect(await run<Status>('setup.status', {})).toMatchObject({ show: false, dismissed: true });
    await run('setup.dismiss', { hidden: false });
    expect(await run<Status>('setup.status', {})).toMatchObject({ show: true, dismissed: false });
  });
});

describe('start page', () => {
  it('is one workspace setting, changed by those who manage it, and clearing it falls back', async () => {
    const s = await run<{ start: { page?: string } }>('workspace.update', { start: { page: 'report:custom.spend' } });
    expect(s.start).toEqual({ page: 'report:custom.spend' });
    expect(await code(run('workspace.update', { start: { page: 'not an id' } }))).toBe('VALIDATION_FAILED');

    expect(await code(run('workspace.update', { start: { page: 'object:custom.request' } }, approver))).toBe('FORBIDDEN');
    // A personal dashboard belongs to one person, so it cannot be everyone's start page.
    expect(await code(run('workspace.update', { start: { page: 'mine:0190f5a2-0000-7000-8000-0000000000d9' } }))).toBe('VALIDATION_FAILED');

    expect((await run<{ start: { page?: string } }>('workspace.update', { start: { page: '' } })).start).toEqual({});
  });
});

describe('approvals', () => {
  let requestId: string;

  it('reach the approvers with what they are about and who asked, by notification and email', async () => {
    mailer.sent.length = 0;
    const r = await run<{ id: string }>(
      'records.create',
      { object: 'custom.request', values: { title: 'Chairs', amount: kes('5000') } },
      requester,
    );
    requestId = r.id;
    await settle();

    const [task] = await run<Task[]>('workflows.tasks', {}, approver);
    expect(task).toMatchObject({
      title: 'Approve a purchase',
      kind: 'approval',
      about: { object: 'custom.request', id: requestId, label: 'Chairs' },
      workflow: { id: 'workflow:custom.approve', name: 'Approve big requests' },
      askedBy: { id: requester, name: 'Chebet Requester' },
      decidedBy: null,
      canAnswer: true,
    });
    // The owner holds no approver role; the requester sees it among what they asked.
    expect(await run<Task[]>('workflows.tasks', {}, owner)).toEqual([]);
    expect((await run<Task[]>('workflows.tasks', { filter: 'asked' }, requester)).map((x) => x.id)).toEqual([task?.id]);

    // The record page shows it to anyone who can read the record, answerable only by approvers.
    const onRecord = await run<Task[]>('workflows.tasksFor', { object: 'custom.request', id: requestId }, requester);
    expect(onRecord).toHaveLength(1);
    expect(onRecord[0]).toMatchObject({ id: task?.id, canAnswer: false });
    expect((await run<Task[]>('workflows.tasksFor', { object: 'custom.request', id: requestId }, approver))[0]?.canAnswer).toBe(true);

    const notices = await run<Notices>('notifications.list', {}, approver);
    expect(notices.unread).toBe(1);
    expect(notices.items[0]).toMatchObject({
      kind: 'approvalAssigned',
      title: 'Approve a purchase: Chairs',
      body: 'Asked by Chebet Requester in Approve big requests',
      read: false,
    });
    // The requester asked, so they are not told it was assigned.
    expect((await run<Notices>('notifications.list', {}, requester)).unread).toBe(0);
    expect(mailer.sent.map((m) => m.to)).toEqual(['approver@start.test']);
    expect(mailer.sent[0]?.text).toContain(`https://app.example.test/w/${tenant}/approvals?tab=waiting&task=${task?.id ?? ''}`);
    expect(notices.items[0]?.link).toEqual({ task: task?.id, tab: 'waiting' });
  });

  it('tell the person who asked when decided, and land in the decider\u2019s decided list', async () => {
    mailer.sent.length = 0;
    await run('me.setPreferences', { notifyByEmail: false }, requester);
    const [task] = await run<Task[]>('workflows.tasks', {}, approver);
    await run('workflows.answer', { taskId: task?.id, decision: 'approved', comment: 'Fine' }, approver);
    await settle();

    expect(await run<Task[]>('workflows.tasks', {}, approver)).toEqual([]);
    const [decided] = await run<Task[]>('workflows.tasks', { filter: 'decided' }, approver);
    expect(decided).toMatchObject({ id: task?.id, decidedBy: { id: approver, name: 'Baraka Approver' }, canAnswer: false });

    const notices = await run<Notices>('notifications.list', {}, requester);
    expect(notices.unread).toBe(1);
    expect(notices.items[0]).toMatchObject({
      kind: 'approvalDecided',
      title: 'Baraka Approver approved Approve a purchase: Chairs',
      body: 'Approve big requests: “Fine”',
      link: { object: 'custom.request', record: requestId },
    });
    // The requester turned email off, so the notice stays in the app.
    expect(mailer.sent).toEqual([]);

    // Reading clears the badge; people only read their own.
    const approverNotice = (await run<Notices>('notifications.list', {}, approver)).items[0]?.id ?? '';
    await run('notifications.read', { ids: [approverNotice] }, requester);
    expect((await run<Notices>('notifications.list', {}, approver)).unread).toBe(1);
    await run('notifications.read', {}, approver);
    expect((await run<Notices>('notifications.list', {}, approver)).unread).toBe(0);
  });

  it('do not show on records the person cannot read', async () => {
    const other = await run<{ id: string }>('records.create', { object: 'custom.request', values: { title: 'Desk', amount: kes('9000') } });
    await settle();
    expect(await code(run('workflows.tasksFor', { object: 'custom.request', id: other.id }, requester))).not.toBe('OK');
    expect(await run<Task[]>('workflows.tasksFor', { object: 'custom.request', id: other.id }, approver)).toHaveLength(1);
  });
});

describe('module contents', () => {
  it('lists what a module adds before it is installed', async () => {
    const c = await run<{
      key: string;
      objects: { key: string; fields: unknown[] }[];
      reports: { id: string; dashboard: boolean }[];
      workflows: unknown[];
    }>('modules.contents', { key: 'accounting' });
    expect(c.key).toBe('accounting');
    expect(c.objects.length).toBeGreaterThan(3);
    expect(c.objects.every((o) => o.fields.length > 0)).toBe(true);
    expect(c.reports.length).toBeGreaterThan(0);
    expect(await code(run('modules.contents', { key: 'nothing-here' }))).toBe('NOT_FOUND');
  });
});

describe('dashboards', () => {
  it('collect report blocks, personal by default, and run like reports', async () => {
    await run('records.create', {
      object: 'custom.request',
      values: { title: 'Pens', amount: kes('300'), date: '2026-12-02' },
    });
    const pinned = await run<{ id: string }>(
      'dashboards.pin',
      {
        report: 'report:custom.spend',
        block: 'kpi',
        to: { name: 'My week' },
      },
      approver,
    );
    expect(pinned.id).toMatch(/^mine:/);
    await run('dashboards.pin', { report: 'report:custom.spend', block: 'trend', to: { id: pinned.id } }, approver);
    // Pinning the same block again replaces it.
    await run('dashboards.pin', { report: 'report:custom.spend', block: 'kpi', to: { id: pinned.id } }, approver);

    const d = await run<Dashboard>('dashboards.get', { id: pinned.id }, approver);
    expect(d.props.kind).toBe('dashboard');
    expect(d.props.elements.map((b) => b.source)).toEqual([
      { report: 'report:custom.spend', block: 'trend' },
      { report: 'report:custom.spend', block: 'kpi' },
    ]);
    expect(Object.keys(d.props.datasets)).toHaveLength(1); // both blocks share the copied dataset

    // Other people do not see it.
    expect((await run<{ id: string }[]>('dashboards.list', {}, requester)).map((x) => x.id)).not.toContain(pinned.id);
    expect(await code(run('dashboards.get', { id: pinned.id }, requester))).toBe('NOT_FOUND');

    const result = await run<ReportResult>('dashboards.run', { id: pinned.id, from: '2026-12-01', to: '2026-12-31' }, approver);
    expect(Object.keys(result.datasets)).toHaveLength(1);

    // Edit mode reorders and removes; blocks it invents are dropped, and sources are kept.
    const kpi = d.props.elements.find((b) => b.source?.block === 'kpi');
    const saved = await run<{ version: number }>(
      'dashboards.save',
      {
        id: pinned.id,
        version: d.version,
        props: {
          ...d.props,
          name: 'This week',
          elements: [
            { ...kpi, width: 6, source: undefined },
            { id: 'made-up', kind: 'kpi', dataset: 'x' },
          ],
        },
      },
      approver,
    );
    const after = await run<Dashboard>('dashboards.get', { id: pinned.id }, approver);
    expect(after.version).toBe(saved.version);
    expect(after.props.name).toBe('This week');
    expect(after.props.elements).toHaveLength(1);
    expect(after.props.elements[0]).toMatchObject({ width: 6, source: { report: 'report:custom.spend', block: 'kpi' } });
    // A stale version is refused.
    expect(await code(run('dashboards.save', { id: pinned.id, version: d.version, props: after.props }, approver))).toBe(
      'VERSION_CONFLICT',
    );

    await run('dashboards.remove', { id: pinned.id }, approver);
    expect(await run<unknown[]>('dashboards.list', {}, approver)).toEqual([]);
  });

  it('shared ones belong to the workspace and need manageViews', async () => {
    expect(
      await code(run('dashboards.pin', { report: 'report:custom.spend', block: 'kpi', to: { name: 'Team', shared: true } }, requester)),
    ).toBe('FORBIDDEN');
    const shared = await run<{ id: string }>('dashboards.pin', {
      report: 'report:custom.spend',
      block: 'kpi',
      to: { name: 'Team', shared: true },
    });
    expect(shared.id).toBe('report:dashboard.team');
    const reports = await run<{ id: string; kind?: string }[]>('reports.list', {}, approver);
    expect(reports.find((r) => r.id === shared.id)?.kind).toBe('dashboard');
    expect((await run<{ id: string; shared: boolean }[]>('dashboards.list', {}, approver)).find((x) => x.id === shared.id)?.shared).toBe(
      true,
    );

    expect(await code(run('dashboards.remove', { id: shared.id }, requester))).toBe('FORBIDDEN');
    await run('dashboards.remove', { id: shared.id });
    expect((await run<{ id: string }[]>('reports.list', {})).map((r) => r.id)).not.toContain(shared.id);
  });
});
