import { sql } from 'kysely';
import type { Actor } from '@ew/shared/contracts';
import type { IdentityHooks } from '@ew/platform/identity';
import { jsonb, type Query, type TableRow, type TenantDatabase } from '@ew/platform/tenancy';
import { DomainError } from '@ew/shared/utils';
import type { CheckRequest, RelationshipStore } from '../application/ports';
import {
  grantsSchema,
  roleInputSchema,
  STARTER_ROLES,
  type Capability,
  type Grants,
  type RecordAction,
  type Role,
  type RoleInput,
} from '../domain/grants';
import {
  ACTION_RELATION,
  assignmentTuple,
  CAPABILITY_RELATION,
  diffTuples,
  grantTuples,
  ids,
  RECORD_RELATION,
  type Tuple,
} from '../domain/relationships';

/** The record facts a permission check needs. */
export interface RecordRef {
  readonly id: string;
  readonly createdBy: Actor;
}

/** Who a record may be shared with. */
export type ShareTarget = { readonly type: 'user'; readonly id: string } | { readonly type: 'role'; readonly key: string };
export type ShareLevel = 'viewer' | 'editor';

/** Which records of an object someone may read: all, or the ones they own plus those shared with them. */
export type ReadScope = { readonly all: true } | { readonly all: false; readonly ownedBy?: string; readonly ids: readonly string[] };

export interface FlushResult {
  readonly applied: number;
  readonly pending: number;
  readonly error?: string;
}

const ROLE_COLUMNS = ['key', 'label', 'description', 'grants', 'system', 'version'] as const;

const toRole = (r: Pick<TableRow<'ew.roles'>, (typeof ROLE_COLUMNS)[number]>): Role => ({
  key: r.key,
  label: r.label,
  description: r.description,
  grants: grantsSchema.parse(r.grants),
  system: r.system,
  version: r.version,
});

/**
 * Workspace access: roles as data, record sharing, and the checks commands make. Relationships
 * live in OpenFGA; every change to them is queued in Postgres with the data it follows and then
 * applied (`flush`), so the two stores cannot drift apart for good.
 */
export class AccessControl {
  constructor(
    private readonly db: TenantDatabase,
    private readonly store: RelationshipStore,
    private readonly opts: { readonly sharedListLimit?: number } = {},
  ) {}

  /** Hooks for IdentityService: a new workspace gets its starter roles; memberships become role assignments. */
  identityHooks(): IdentityHooks {
    const assignments = (q: Query, tenantId: string, who: string, from: string | undefined, to: string | undefined): Promise<void> =>
      enqueue(
        q,
        tenantId,
        to !== undefined ? [assignmentTuple(tenantId, to, who)] : [],
        from !== undefined ? [assignmentTuple(tenantId, from, who)] : [],
      );
    return {
      workspaceCreated: async (q, tenantId) => {
        await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(q);
        await q
          .insertInto('ew.roles')
          .values(
            STARTER_ROLES.map((r) => ({
              tenant_id: tenantId,
              key: r.key,
              label: r.label,
              description: r.description,
              grants: jsonb(r.grants),
              system: r.system,
            })),
          )
          .execute();
        await enqueue(
          q,
          tenantId,
          STARTER_ROLES.flatMap((r) => grantTuples(tenantId, r.key, r.grants)),
          [],
        );
      },
      agentChanged: (q, ch) => assignments(q, ch.tenantId, ids.agent(ch.agentId), ch.from, ch.to),
      membershipChanged: (q, ch) => assignments(q, ch.tenantId, ids.user(ch.userId), ch.from, ch.to),
    };
  }

  /** Queue relationship changes in the caller's transaction (for other platform services). */
  enqueue(q: Query, tenantId: string, writes: readonly Tuple[], deletes: readonly Tuple[]): Promise<void> {
    return enqueue(q, tenantId, writes, deletes);
  }

  /**
   * Apply queued relationship changes to OpenFGA, oldest first. One process applies at a time;
   * when another holds the turn this returns at once (the background worker's way). A failure
   * stops the run (order matters) and is retried on the next call. Never throws.
   */
  flush(batch = 200): Promise<FlushResult> {
    return this.applyQueued(batch, undefined);
  }

  /**
   * Apply everything queued so far before returning, for changes the caller relies on at once
   * (a new owner, an accepted invitation, a role change). Waits for another process's turn, up to
   * waitMs in all, then applies batch after batch until every change queued before the call is in
   * OpenFGA; changes queued later do not keep it waiting. Never throws: on a failure or timeout the
   * changes stay queued for the worker. `pending` counts the changes from before the call still
   * waiting.
   */
  async settle(waitMs = 5_000): Promise<FlushResult> {
    const until = Date.now() + waitMs;
    const mark =
      (
        await this.db.systemDb
          .selectFrom('ew.authz_changes')
          .select((eb) => eb.fn.max('id').as('id'))
          .executeTakeFirst()
      )?.id ?? null;
    if (mark === null) return { applied: 0, pending: 0 };
    let applied = 0;
    for (;;) {
      const waiting = await this.pending(mark);
      if (waiting === 0) return { applied, pending: 0 };
      const left = until - Date.now();
      if (left <= 0) return { applied, pending: waiting, error: `Not all changes applied within ${String(waitMs)} ms` };
      const r = await this.applyQueued(200, left);
      applied += r.applied;
      if (r.error !== undefined) return { applied, pending: await this.pending(mark), error: r.error };
    }
  }

  /** Changes not applied yet; only those up to `through` when it is given. */
  private async pending(through?: string): Promise<number> {
    let query = this.db.systemDb
      .selectFrom('ew.authz_changes')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('applied_at', 'is', null);
    if (through !== undefined) query = query.where('id', '<=', through);
    return Number((await query.executeTakeFirst())?.n ?? 0);
  }

  /**
   * One turn: take the lock (or wait up to waitMs for it), then apply up to batch changes. Holds one
   * pooled connection, and counts what is left only after giving it back: asking the pool for a
   * second connection while holding one deadlocks when every caller does the same.
   */
  private async applyQueued(batch: number, waitMs: number | undefined): Promise<FlushResult> {
    const turn = await this.oneTurn(batch, waitMs);
    return {
      applied: turn.applied,
      pending: turn.failed ? -1 : await this.pending(),
      ...(turn.error !== undefined ? { error: turn.error } : {}),
    };
  }

  private async oneTurn(batch: number, waitMs: number | undefined): Promise<{ applied: number; error?: string; failed?: true }> {
    let applied = 0;
    try {
      return await this.db.systemTx(async (q) => {
        if (!(await takeQueueTurn(q, waitMs))) return { applied: 0 };
        const rows = await q
          .selectFrom('ew.authz_changes')
          .select(['id', 'writes', 'deletes'])
          .where('applied_at', 'is', null)
          .orderBy('id')
          .limit(batch)
          .execute();
        for (const r of rows) {
          try {
            await this.store.write(r.writes as unknown as Tuple[], r.deletes as unknown as Tuple[]);
            await q
              .updateTable('ew.authz_changes')
              .set((eb) => ({ applied_at: sql<Date>`now()`, attempts: eb('attempts', '+', 1), last_error: null }))
              .where('id', '=', r.id)
              .execute();
            applied++;
          } catch (e) {
            const error = e instanceof Error ? e.message : String(e);
            await q
              .updateTable('ew.authz_changes')
              .set((eb) => ({ attempts: eb('attempts', '+', 1), last_error: error.slice(0, 2000) }))
              .where('id', '=', r.id)
              .execute();
            return { applied, error };
          }
        }
        return { applied };
      });
    } catch (e) {
      if (e instanceof QueueBusy) return { applied: 0, error: `Another process kept the queue for more than ${String(waitMs)} ms` };
      return { applied, error: e instanceof Error ? e.message : String(e), failed: true };
    }
  }

  async roles(tenantId: string): Promise<Role[]> {
    return this.db.tx(tenantId, async (q) =>
      (await q.selectFrom('ew.roles').select(ROLE_COLUMNS).orderBy('system', 'desc').orderBy('key').execute()).map(toRole),
    );
  }

  /**
   * Create a role, or change one (pass the version you read). System roles cannot be changed.
   * Relationship changes are queued with the role and applied before this returns.
   */
  async defineRole(tenantId: string, input: RoleInput, expectedVersion?: number): Promise<Role> {
    const r = roleInputSchema.parse(input);
    const role = await this.db.tx(tenantId, async (q) => {
      const cur = await q.selectFrom('ew.roles').select(ROLE_COLUMNS).where('key', '=', r.key).forUpdate().executeTakeFirst();
      if (cur?.system) throw new DomainError('FORBIDDEN', `The ${cur.label} role is built in and cannot be changed`);
      if (cur && expectedVersion !== cur.version)
        throw new DomainError('CONFLICT', `Role "${r.key}" changed since you read it (now version ${String(cur.version)})`, {
          version: cur.version,
        });
      if (!cur && expectedVersion !== undefined) throw new DomainError('NOT_FOUND', `This workspace has no role "${r.key}"`);
      const before = cur ? grantTuples(tenantId, r.key, grantsSchema.parse(cur.grants)) : [];
      const { writes, deletes } = diffTuples(before, grantTuples(tenantId, r.key, r.grants));
      const row = cur
        ? await q
            .updateTable('ew.roles')
            .set((eb) => ({ label: r.label, description: r.description, grants: jsonb(r.grants), version: eb('version', '+', 1) }))
            .where('key', '=', r.key)
            .returning(ROLE_COLUMNS)
            .executeTakeFirstOrThrow()
        : await q
            .insertInto('ew.roles')
            .values({ tenant_id: tenantId, key: r.key, label: r.label, description: r.description, grants: jsonb(r.grants) })
            .returning(ROLE_COLUMNS)
            .executeTakeFirstOrThrow();
      await enqueue(q, tenantId, writes, deletes);
      return toRole(row);
    });
    await this.settle();
    return role;
  }

  /** Remove a role nobody holds. System roles stay. */
  async removeRole(tenantId: string, key: string): Promise<void> {
    await this.db.tx(tenantId, async (q) => {
      const cur = await q.selectFrom('ew.roles').select(ROLE_COLUMNS).where('key', '=', key).forUpdate().executeTakeFirst();
      if (!cur) throw new DomainError('NOT_FOUND', `This workspace has no role "${key}"`);
      if (cur.system) throw new DomainError('FORBIDDEN', `The ${cur.label} role is built in and cannot be removed`);
      const held = await q
        .selectFrom('ew.memberships')
        .select('user_id')
        .where('tenant_id', '=', tenantId)
        .where('role', '=', key)
        .limit(1)
        .executeTakeFirst();
      if (held) throw new DomainError('CONFLICT', `People still hold the ${cur.label} role; give them another role first`);
      const agent = await q
        .selectFrom('ew.agents')
        .select('id')
        .where('tenant_id', '=', tenantId)
        .where('role', '=', key)
        .where('revoked_at', 'is', null)
        .limit(1)
        .executeTakeFirst();
      if (agent) throw new DomainError('CONFLICT', `Agents still hold the ${cur.label} role; revoke them or give them another role first`);
      await q.deleteFrom('ew.roles').where('key', '=', key).execute();
      await enqueue(q, tenantId, [], grantTuples(tenantId, key, grantsSchema.parse(cur.grants)));
    });
    await this.settle();
  }

  /** Queue relationship changes in their own transaction and apply them. */
  async enqueueFor(tenantId: string, writes: readonly Tuple[], deletes: readonly Tuple[]): Promise<void> {
    await this.db.tx(tenantId, (q) => enqueue(q, tenantId, writes, deletes));
    await this.settle();
  }

  /** The grants of the roles a person and their agent hold now. */
  async grantsOf(tenantId: string, userId: string, agentId: string | undefined): Promise<Grants[]> {
    return this.db.tx(tenantId, async (q) => {
      const member = await q
        .selectFrom('ew.memberships')
        .select('role')
        .where('tenant_id', '=', tenantId)
        .where('user_id', '=', userId)
        .executeTakeFirst();
      const agent =
        agentId === undefined
          ? undefined
          : await q.selectFrom('ew.agents').select('role').where('tenant_id', '=', tenantId).where('id', '=', agentId).executeTakeFirst();
      const held = [member?.role, agent?.role].filter((r): r is string => typeof r === 'string');
      if (held.length === 0) return [];
      const rows = await q.selectFrom('ew.roles').select('grants').where('key', 'in', held).execute();
      return rows.map((r) => grantsSchema.parse(r.grants));
    });
  }

  /** The checks for one actor in one workspace. */
  for(tenantId: string, actor: Actor): Access {
    return new Access(this, this.store, tenantId, actor, this.opts.sharedListLimit ?? 1000);
  }
}

/** One process at a time applies the queue, holding this transaction-scoped advisory lock. */
const QUEUE_LOCK = 7465747;

class QueueBusy extends Error {}

/** Take the queue's turn: at once or not at all, or waiting up to waitMs (else QueueBusy). */
async function takeQueueTurn(q: Query, waitMs: number | undefined): Promise<boolean> {
  if (waitMs === undefined) {
    const r = await sql<{ ok: boolean }>`SELECT pg_try_advisory_xact_lock(${QUEUE_LOCK}) AS ok`.execute(q);
    return r.rows[0]?.ok === true;
  }
  // SET takes no parameters; the value is a whole number computed here.
  await sql`SET LOCAL lock_timeout = ${sql.raw(String(Math.max(1, Math.ceil(waitMs))))}`.execute(q);
  try {
    await sql`SELECT pg_advisory_xact_lock(${QUEUE_LOCK})`.execute(q);
    return true;
  } catch (e) {
    if ((e as { code?: string }).code === '55P03') throw new QueueBusy();
    throw e;
  }
}

async function enqueue(q: Query, tenantId: string, writes: readonly Tuple[], deletes: readonly Tuple[]): Promise<void> {
  if (writes.length + deletes.length === 0) return;
  await q
    .insertInto('ew.authz_changes')
    .values({ tenant_id: tenantId, writes: jsonb(writes), deletes: jsonb(deletes) })
    .execute();
}

/** The user who owns a record: its creator, or the user an agent created it for. */
export function recordOwner(createdBy: Actor): string | undefined {
  if (createdBy.type === 'user') return createdBy.id;
  if (createdBy.type === 'agent') return createdBy.onBehalfOf;
  return undefined;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * Permission checks for one actor. A user is checked as themselves. An agent is checked as
 * itself and as its user, and is allowed only what both are: an agent never exceeds its user.
 */
export class Access {
  private readonly principals: readonly string[];

  constructor(
    private readonly control: AccessControl,
    private readonly store: RelationshipStore,
    readonly tenantId: string,
    readonly actor: Actor,
    private readonly sharedListLimit: number,
  ) {
    if (actor.type === 'user') this.principals = [ids.user(actor.id)];
    // The person first: "shared with me" lists start from them and are then narrowed to the agent.
    else if (actor.type === 'agent') this.principals = [ids.user(actor.onBehalfOf), ids.agent(actor.id)];
    else this.principals = [];
  }

  private held: Promise<Grants[]> | undefined;

  private get userId(): string | undefined {
    return this.actor.type === 'user' ? this.actor.id : this.actor.type === 'agent' ? this.actor.onBehalfOf : undefined;
  }

  /** True when every principal passes its check. */
  private async all(make: (principal: string) => CheckRequest): Promise<boolean> {
    if (this.principals.length === 0) return false;
    return (await this.store.check(this.principals.map(make))).every(Boolean);
  }

  private objectContext(objectKey: string): Tuple[] {
    return [{ user: ids.workspace(this.tenantId), relation: 'workspace', object: ids.object(this.tenantId, objectKey) }];
  }

  private recordContext(objectKey: string, rec: RecordRef, principal: string): Tuple[] {
    const object = ids.record(this.tenantId, objectKey, rec.id);
    const ctx = [...this.objectContext(objectKey), { user: ids.object(this.tenantId, objectKey), relation: 'parent', object }];
    const owner = recordOwner(rec.createdBy);
    if (owner !== undefined && owner === this.userId) ctx.push({ user: principal, relation: 'owner', object });
    return ctx;
  }

  async can(capability: Capability): Promise<boolean> {
    return this.all((p) => ({ user: p, relation: CAPABILITY_RELATION[capability], object: ids.workspace(this.tenantId) }));
  }

  async assertCan(capability: Capability): Promise<void> {
    if (!(await this.can(capability))) throw new DomainError('FORBIDDEN', `Your role does not allow ${capability}`, { capability });
  }

  async canCreate(objectKey: string): Promise<boolean> {
    const object = ids.object(this.tenantId, objectKey);
    return this.all((p) => ({ user: p, relation: ACTION_RELATION.create.all, object, context: this.objectContext(objectKey) }));
  }

  async assertCanCreate(objectKey: string): Promise<void> {
    if (!(await this.canCreate(objectKey))) throw new DomainError('FORBIDDEN', `Your role does not allow creating ${objectKey} records`);
  }

  async canRecord(objectKey: string, rec: RecordRef, action: Exclude<RecordAction, 'create'>): Promise<boolean> {
    const object = ids.record(this.tenantId, objectKey, rec.id);
    return this.all((p) => ({ user: p, relation: RECORD_RELATION[action], object, context: this.recordContext(objectKey, rec, p) }));
  }

  /** The same for many records in one go, in their order. */
  async canRecords(objectKey: string, recs: readonly RecordRef[], action: Exclude<RecordAction, 'create'>): Promise<boolean[]> {
    const { principals } = this;
    if (principals.length === 0) return recs.map(() => false);
    const res = await this.store.check(
      recs.flatMap((rec) =>
        principals.map((p) => ({
          user: p,
          relation: RECORD_RELATION[action],
          object: ids.record(this.tenantId, objectKey, rec.id),
          context: this.recordContext(objectKey, rec, p),
        })),
      ),
    );
    return recs.map((_, i) => res.slice(i * principals.length, (i + 1) * principals.length).every(Boolean));
  }

  async assertRecord(objectKey: string, rec: RecordRef, action: Exclude<RecordAction, 'create'>): Promise<void> {
    if (await this.canRecord(objectKey, rec, action)) return;
    // Someone who cannot read a record is not told it exists.
    if (action !== 'read' && (await this.canRecord(objectKey, rec, 'read')))
      throw new DomainError('FORBIDDEN', `You may not ${action} this record`);
    throw new DomainError('NOT_FOUND', `No ${objectKey} record ${rec.id}`);
  }

  /** Which records of an object this actor may read. */
  async readScope(objectKey: string): Promise<ReadScope> {
    if (this.principals.length === 0) return { all: false, ids: [] };
    const object = ids.object(this.tenantId, objectKey);
    const ctx = this.objectContext(objectKey);
    const checks = this.principals.flatMap((p) => [
      { user: p, relation: 'reader', object, context: ctx },
      { user: p, relation: 'own_reader', object, context: ctx },
    ]);
    const res = await this.store.check(checks);
    const every = (offset: number): boolean => this.principals.every((_, i) => res[i * 2 + offset]);
    if (every(0)) return { all: true };
    const own = every(1);
    const prefix = `record:${this.tenantId}/${objectKey}/`;
    const [first, ...rest] = this.principals;
    let shared = first
      ? (await this.store.listObjects(first, 'can_read', 'record', this.sharedListLimit)).filter((o) => o.startsWith(prefix))
      : [];
    for (const p of rest) {
      // An agent sees a shared record only if it may read it as well.
      if (shared.length === 0) break;
      const ok = await this.store.check(
        shared.map((o) => ({
          user: p,
          relation: 'can_read',
          object: o,
          context: [...ctx, { user: object, relation: 'parent', object: o }],
        })),
      );
      shared = shared.filter((_, i) => ok[i]);
    }
    const owner = this.userId;
    return { all: false, ...(own && owner ? { ownedBy: owner } : {}), ids: shared.map((o) => o.slice(prefix.length)) };
  }

  /**
   * Fields of an object that this actor neither sees nor changes: what their role hides and, for an agent, what its
   * own role hides too. The steps of a workflow see every field: whoever built it chose what it reads and where that goes.
   */
  async hiddenFields(objectKey: string): Promise<ReadonlySet<string>> {
    const { actor, userId } = this;
    if (userId === undefined || (actor.type !== 'user' && actor.type !== 'agent') || actor.via !== undefined) return NONE;
    const hidden = (await this.roles(userId)).flatMap((g) => g.objects[objectKey]?.hide ?? []);
    return hidden.length === 0 ? NONE : new Set(hidden);
  }

  private roles(userId: string): Promise<Grants[]> {
    this.held ??= this.control.grantsOf(this.tenantId, userId, this.actor.type === 'agent' ? this.actor.id : undefined);
    return this.held;
  }

  /** Whether the roles held allow an action on records of any object: their own or all. Single shared records do not count. */
  async actsOnSome(action: RecordAction): Promise<boolean> {
    const { userId } = this;
    if (userId === undefined) return false;
    const roles = await this.roles(userId);
    if (roles.length === 0) return false;
    const objects = new Set(['*', ...roles.flatMap((g) => Object.keys(g.objects))]);
    const allows = (g: Grants, object: string): boolean => Boolean(g.objects[object]?.[action]) || Boolean(g.objects['*']?.[action]);
    return [...objects].some((object) => roles.every((g) => allows(g, object)));
  }

  /** Share a record. Needs update rights on it. */
  async share(objectKey: string, rec: RecordRef, target: ShareTarget, level: ShareLevel): Promise<void> {
    await this.assertRecord(objectKey, rec, 'update');
    const object = ids.record(this.tenantId, objectKey, rec.id);
    const user = this.targetId(target);
    const other: ShareLevel = level === 'viewer' ? 'editor' : 'viewer';
    await this.control.enqueueFor(this.tenantId, [{ user, relation: level, object }], [{ user, relation: other, object }]);
  }

  async unshare(objectKey: string, rec: RecordRef, target: ShareTarget): Promise<void> {
    await this.assertRecord(objectKey, rec, 'update');
    const object = ids.record(this.tenantId, objectKey, rec.id);
    const user = this.targetId(target);
    await this.control.enqueueFor(
      this.tenantId,
      [],
      [
        { user, relation: 'viewer', object },
        { user, relation: 'editor', object },
      ],
    );
  }

  /** Who a record is shared with directly. */
  async shares(objectKey: string, rec: RecordRef): Promise<{ target: ShareTarget; level: ShareLevel }[]> {
    await this.assertRecord(objectKey, rec, 'read');
    const tuples = await this.store.read(ids.record(this.tenantId, objectKey, rec.id));
    const out: { target: ShareTarget; level: ShareLevel }[] = [];
    for (const t of tuples) {
      if (t.relation !== 'viewer' && t.relation !== 'editor') continue;
      const level: ShareLevel = t.relation;
      if (t.user.startsWith('user:')) out.push({ target: { type: 'user', id: t.user.slice(5) }, level });
      else {
        const m = /^role:[^/]+\/([a-z0-9_]+)#assignee$/.exec(t.user);
        if (m?.[1]) out.push({ target: { type: 'role', key: m[1] }, level });
      }
    }
    return out;
  }

  private targetId(t: ShareTarget): string {
    return t.type === 'user' ? ids.user(t.id) : ids.roleAssignees(this.tenantId, t.key);
  }

  /**
   * Whether the actor holds one of these roles. An agent must hold one itself and its person too,
   * like every other check.
   */
  async holdsAnyRole(roleKeys: readonly string[]): Promise<boolean> {
    if (this.principals.length === 0 || roleKeys.length === 0) return false;
    const res = await this.store.check(
      this.principals.flatMap((p) => roleKeys.map((k) => ({ user: p, relation: 'assignee', object: ids.role(this.tenantId, k) }))),
    );
    return this.principals.every((_, i) => res.slice(i * roleKeys.length, (i + 1) * roleKeys.length).some(Boolean));
  }

  /** Whether the actor's user holds the given role (e.g. only owners manage owners). */
  async holdsRole(roleKey: string): Promise<boolean> {
    const user = this.userId;
    if (!user) return false;
    return (await this.store.check([{ user: ids.user(user), relation: 'assignee', object: ids.role(this.tenantId, roleKey) }]))[0] === true;
  }
}
