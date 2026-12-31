/**
 * Access control end to end on real Postgres and a real OpenFGA server
 * (EW_TEST_OPENFGA_URL, default http://localhost:58080).
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '@ew/shared/contracts';
import { IDENTITY_MIGRATIONS, IdentityService } from '@ew/platform/identity';
import { createTestDatabase, PLATFORM_MIGRATIONS, type TestDatabase } from '@ew/platform/tenancy';
import { uuidv7 } from '@ew/shared/utils';
import { AccessControl, assignmentTuple, AUTHZ_MIGRATIONS, authzIds, OpenFgaStore, type RecordRef } from '../../src';

let t: TestDatabase;
let ac: AccessControl;
let identity: IdentityService;
const PASS = 'a long and memorable passphrase';

beforeAll(async () => {
  t = await createTestDatabase();
  await t.schemas.migrate([...PLATFORM_MIGRATIONS, ...IDENTITY_MIGRATIONS, ...AUTHZ_MIGRATIONS]);
  const store = await OpenFgaStore.connect({
    apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
    storeName: `ew-test-${randomBytes(6).toString('hex')}`,
  });
  ac = new AccessControl(t.db, store);
  identity = new IdentityService(t.db, undefined, ac.identityHooks());
});
afterAll(async () => {
  await t.drop();
});

async function member(tenantId: string, ownerId: string, email: string, role: string): Promise<string> {
  const inv = await identity.invite(tenantId, ownerId, email, role);
  const s = await identity.signUp({ email, password: PASS, displayName: email, workspaceName: email });
  await identity.acceptInvitation(inv.token, s.session.user);
  await ac.flush();
  return s.session.user.id;
}

const user = (id: string): Actor => ({ type: 'user', id });
const rec = (createdBy: string): RecordRef => ({ id: uuidv7(), createdBy: user(createdBy) });

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return (e as { code?: string }).code ?? 'ERR';
  }
}

describe('access control', () => {
  let tenant: string;
  let owner: string;
  let editor: string;
  let viewer: string;

  beforeAll(async () => {
    const s = await identity.signUp({ email: 'owner@ac.test', password: PASS, displayName: 'O', workspaceName: 'AC' });
    tenant = s.tenantId;
    owner = s.session.user.id;
    expect((await ac.flush()).pending).toBe(0);
    editor = await member(tenant, owner, 'member@ac.test', 'member');
    viewer = await member(tenant, owner, 'viewer@ac.test', 'viewer');
  });

  it('starter roles: owner does everything, members edit and delete their own, viewers read', async () => {
    expect(await ac.for(tenant, user(owner)).can('manageRoles')).toBe(true);
    expect(await ac.for(tenant, user(editor)).can('manageMetadata')).toBe(false);
    const mine = rec(editor);
    const theirs = rec(owner);
    const e = ac.for(tenant, user(editor));
    expect(await e.canCreate('custom.task')).toBe(true);
    expect(await e.canRecord('custom.task', theirs, 'update')).toBe(true);
    expect(await e.canRecord('custom.task', theirs, 'delete')).toBe(false);
    expect(await e.canRecord('custom.task', mine, 'delete')).toBe(true);
    const v = ac.for(tenant, user(viewer));
    expect(await v.canCreate('custom.task')).toBe(false);
    expect(await v.readScope('custom.task')).toEqual({ all: true });
    expect(await code(v.assertRecord('custom.task', theirs, 'update'))).toBe('FORBIDDEN');
  });

  it('custom roles: grants per object, own-record scope, and changes take effect', async () => {
    await ac.defineRole(tenant, {
      key: 'sales',
      label: 'Sales',
      description: '',
      grants: { capabilities: [], objects: { 'custom.deal': { read: 'own', create: true, update: 'own' } } },
    });
    const rep = await member(tenant, owner, 'rep@ac.test', 'sales');
    const a = ac.for(tenant, user(rep));
    expect(await a.canCreate('custom.deal')).toBe(true);
    expect(await a.canCreate('custom.task')).toBe(false);
    expect(await a.readScope('custom.deal')).toEqual({ all: false, ownedBy: rep, ids: [] });
    expect(await a.readScope('custom.task')).toEqual({ all: false, ids: [] });
    const other = rec(owner);
    expect(await code(a.assertRecord('custom.deal', other, 'read'))).toBe('NOT_FOUND');
    expect(await a.canRecord('custom.deal', rec(rep), 'update')).toBe(true);

    const [sales] = (await ac.roles(tenant)).filter((r) => r.key === 'sales');
    await ac.defineRole(
      tenant,
      { key: 'sales', label: 'Sales', description: '', grants: { capabilities: [], objects: { 'custom.deal': { read: 'all' } } } },
      sales?.version,
    );
    expect(await a.canCreate('custom.deal')).toBe(false);
    expect(await a.readScope('custom.deal')).toEqual({ all: true });
    expect(
      await code(
        ac.defineRole(tenant, { key: 'sales', label: 'S', description: '', grants: { capabilities: [], objects: {} } }, sales?.version),
      ),
    ).toBe('CONFLICT');
    expect(await code(ac.removeRole(tenant, 'sales'))).toBe('CONFLICT');
    expect(
      await code(ac.defineRole(tenant, { key: 'owner', label: 'Me', description: '', grants: { capabilities: [], objects: {} } }, 1)),
    ).toBe('FORBIDDEN');
  });

  it('sharing gives access to one record, to a person or a role', async () => {
    await ac.defineRole(tenant, { key: 'guest', label: 'Guest', description: '', grants: { capabilities: [], objects: {} } });
    const guest = await member(tenant, owner, 'guest@ac.test', 'guest');
    const r1 = rec(owner);
    const r2 = rec(owner);
    const g = ac.for(tenant, user(guest));
    expect(await g.canRecord('custom.task', r1, 'read')).toBe(false);
    await ac.for(tenant, user(owner)).share('custom.task', r1, { type: 'user', id: guest }, 'editor');
    await ac.for(tenant, user(owner)).share('custom.task', r2, { type: 'role', key: 'guest' }, 'viewer');
    expect(await g.canRecord('custom.task', r1, 'update')).toBe(true);
    expect(await g.canRecord('custom.task', r1, 'delete')).toBe(false);
    expect(await g.canRecord('custom.task', r2, 'read')).toBe(true);
    expect(await g.canRecord('custom.task', r2, 'update')).toBe(false);
    const scope = await g.readScope('custom.task');
    expect(scope.all).toBe(false);
    expect(!scope.all && [...scope.ids].sort()).toEqual([r1.id, r2.id].sort());
    expect(await ac.for(tenant, user(owner)).shares('custom.task', r1)).toEqual([{ target: { type: 'user', id: guest }, level: 'editor' }]);
    // A viewer cannot share what they cannot edit.
    expect(await code(ac.for(tenant, user(viewer)).share('custom.task', r1, { type: 'user', id: viewer }, 'editor'))).toBe('FORBIDDEN');
    await ac.for(tenant, user(owner)).unshare('custom.task', r1, { type: 'user', id: guest });
    expect(await g.canRecord('custom.task', r1, 'read')).toBe(false);
  });

  it('an agent gets only what both it and its user may do', async () => {
    const agentId = uuidv7();
    await ac.enqueueFor(tenant, [assignmentTuple(tenant, 'admin', authzIds.agent(agentId))], []);
    const asAgent = ac.for(tenant, { type: 'agent', id: agentId, onBehalfOf: viewer });
    expect(await asAgent.canCreate('custom.task')).toBe(false); // the viewer cannot
    expect(await asAgent.readScope('custom.task')).toEqual({ all: true });
    expect(await ac.for(tenant, user(viewer)).holdsAnyRole(['viewer', 'approver'])).toBe(true);
    expect(await asAgent.holdsAnyRole(['viewer'])).toBe(false); // the agent itself is an admin
    expect(await asAgent.holdsAnyRole(['viewer', 'admin'])).toBe(true);
    const narrow = uuidv7();
    await ac.enqueueFor(tenant, [assignmentTuple(tenant, 'viewer', authzIds.agent(narrow))], []);
    const ownerAgent = ac.for(tenant, { type: 'agent', id: narrow, onBehalfOf: owner });
    expect(await ownerAgent.canCreate('custom.task')).toBe(false); // the agent's role cannot
    expect(await ownerAgent.can('manageMembers')).toBe(false);
    expect(await ownerAgent.canRecord('custom.task', rec(owner), 'read')).toBe(true);

    expect(await asAgent.actsOnSome('read')).toBe(true);
    expect(await ac.for(tenant, user(viewer)).actsOnSome('update')).toBe(false);
    expect(await ac.for(tenant, user(owner)).actsOnSome('delete')).toBe(true);

    // Records shared with the person reach their agent only if the agent may read them too.
    await ac.defineRole(tenant, { key: 'nobody', label: 'Nobody', description: '', grants: { capabilities: [], objects: {} } });
    const person = await member(tenant, owner, 'person@ac.test', 'nobody');
    const shared = rec(owner);
    await ac.for(tenant, user(owner)).share('custom.task', shared, { type: 'user', id: person }, 'viewer');
    const reader = uuidv7();
    await ac.enqueueFor(tenant, [assignmentTuple(tenant, 'viewer', authzIds.agent(reader))], []);
    expect(await ac.for(tenant, { type: 'agent', id: reader, onBehalfOf: person }).readScope('custom.task')).toEqual({
      all: false,
      ids: [shared.id],
    });
    const blind = uuidv7();
    await ac.enqueueFor(tenant, [assignmentTuple(tenant, 'nobody', authzIds.agent(blind))], []);
    expect(await ac.for(tenant, { type: 'agent', id: blind, onBehalfOf: person }).readScope('custom.task')).toEqual({
      all: false,
      ids: [],
    });
  });

  it('one workspace grants nothing in another', async () => {
    const b = await identity.signUp({ email: 'other@ac.test', password: PASS, displayName: 'B', workspaceName: 'B' });
    await ac.flush();
    const outsider = ac.for(tenant, user(b.session.user.id));
    expect(await outsider.can('manageRoles')).toBe(false);
    expect(await outsider.readScope('custom.task')).toEqual({ all: false, ids: [] });
    expect(await ac.for(b.tenantId, user(owner)).canCreate('custom.task')).toBe(false);
    expect((await ac.roles(b.tenantId)).map((r) => r.key)).toEqual(['owner', 'admin', 'client', 'member', 'viewer']);
  });

  it('role changes and removals follow memberships', async () => {
    const x = await member(tenant, owner, 'x@ac.test', 'viewer');
    await identity.setRole(tenant, x, 'member');
    await ac.flush();
    expect(await ac.for(tenant, user(x)).canCreate('custom.task')).toBe(true);
    await identity.setRole(tenant, x, undefined);
    await ac.flush();
    expect(await ac.for(tenant, user(x)).readScope('custom.task')).toEqual({ all: false, ids: [] });
    expect(await code(identity.setRole(tenant, viewer, 'nope'))).toBe('VALIDATION_FAILED');
  });

  it('a failed apply is kept and retried in order', async () => {
    const broken = new AccessControl(t.db, {
      check: () => Promise.resolve([]),
      listObjects: () => Promise.resolve([]),
      read: () => Promise.resolve([]),
      write: () => Promise.reject(new Error('openfga down')),
    });
    await t.db.tx(tenant, (q) => broken.enqueue(q, tenant, [assignmentTuple(tenant, 'viewer', authzIds.user(uuidv7()))], []));
    const r = await broken.flush();
    expect(r).toMatchObject({ applied: 0, pending: 1, error: 'openfga down' });
    expect((await ac.flush()).pending).toBe(0);
  });

  describe('when another process holds the queue', () => {
    /** Hold the queue's turn in a transaction of its own, as a busy worker would. */
    async function hold(): Promise<() => Promise<void>> {
      const c = await t.owner.connect();
      await c.query('BEGIN');
      await c.query('SELECT pg_advisory_xact_lock(7465747)');
      return async () => {
        await c.query('COMMIT');
        c.release();
      };
    }

    it('flush returns at once, settle waits its turn and applies', async () => {
      const x = uuidv7();
      const release = await hold();
      await t.db.tx(tenant, (q) => ac.enqueue(q, tenant, [assignmentTuple(tenant, 'admin', authzIds.user(x))], []));
      expect(await ac.flush()).toMatchObject({ applied: 0 });
      const settling = ac.settle();
      setTimeout(() => void release(), 150);
      expect(await settling).toMatchObject({ pending: 0 });
      expect(await ac.for(tenant, user(x)).can('manageRoles')).toBe(true);
    });

    it('settle gives up after its time, keeps the changes queued, and never throws', async () => {
      const x = uuidv7();
      const release = await hold();
      await t.db.tx(tenant, (q) => ac.enqueue(q, tenant, [assignmentTuple(tenant, 'viewer', authzIds.user(x))], []));
      const r = await ac.settle(200);
      expect(r.pending).toBe(1);
      expect(r.error).toMatch(/more than|within/);
      await release();
      expect(await ac.settle()).toMatchObject({ pending: 0 });
    });

    it('many callers at once never wait on each other for a pooled connection', async () => {
      // More callers than the owner pool has connections (4), each with a change of its own.
      const people = Array.from({ length: 8 }, () => uuidv7());
      for (const x of people)
        await t.db.tx(tenant, (q) => ac.enqueue(q, tenant, [assignmentTuple(tenant, 'viewer', authzIds.user(x))], []));
      const results = await Promise.all([...people.map(() => ac.settle()), ...people.map(() => ac.flush())]);
      expect(results.every((r) => r.error === undefined)).toBe(true);
      expect((await ac.settle()).pending).toBe(0);
      for (const x of people) expect(await ac.for(tenant, user(x)).readScope('custom.task')).toEqual({ all: true });
    }, 20_000);

    it('a role change is in effect when it returns, even while the worker is busy', async () => {
      const release = await hold();
      setTimeout(() => void release(), 150);
      await ac.defineRole(tenant, {
        key: 'auditor',
        label: 'Auditor',
        description: '',
        grants: { capabilities: ['manageRoles'], objects: {} },
      });
      const x = await member(tenant, owner, 'auditor@ac.test', 'auditor');
      expect(await ac.for(tenant, user(x)).can('manageRoles')).toBe(true);
    });
  });
});
