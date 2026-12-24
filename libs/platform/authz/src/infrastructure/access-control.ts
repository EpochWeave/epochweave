import type { PoolClient } from 'pg';
import type { Actor } from '@ew/shared/contracts';
import type { IdentityHooks } from '@ew/platform/identity';
import type { TenantDatabase } from '@ew/platform/tenancy';
import { DomainError } from '@ew/shared/utils';
import type { CheckRequest, RelationshipStore } from '../application/ports';
import {
  grantsSchema,
  OWNER_ROLE,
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

interface RoleRow {
  key: string;
  label: string;
  description: string;
  grants: Grants;
  system: boolean;
  version: number;
}

const toRole = (r: RoleRow): Role => ({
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
    return {
      workspaceCreated: async (c, tenantId) => {
        await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
        for (const r of STARTER_ROLES) {
          await c.query('INSERT INTO ew.roles (tenant_id, key, label, description, grants, system) VALUES ($1,$2,$3,$4,$5,$6)', [
            tenantId,
            r.key,
            r.label,
            r.description,
            JSON.stringify(r.grants),
            r.system,
          ]);
        }
        await enqueue(
          c,
          tenantId,
          STARTER_ROLES.flatMap((r) => grantTuples(tenantId, r.key, r.grants)),
          [],
        );
      },
      agentChanged: async (c, ch) => {
        const who = ids.agent(ch.agentId);
        await enqueue(
          c,
          ch.tenantId,
          ch.to !== undefined ? [assignmentTuple(ch.tenantId, ch.to, who)] : [],
          ch.from !== undefined ? [assignmentTuple(ch.tenantId, ch.from, who)] : [],
        );
      },
      membershipChanged: async (c, ch) => {
        const who = ids.user(ch.userId);
        await enqueue(
          c,
          ch.tenantId,
          ch.to !== undefined ? [assignmentTuple(ch.tenantId, ch.to, who)] : [],
          ch.from !== undefined ? [assignmentTuple(ch.tenantId, ch.from, who)] : [],
        );
      },
    };
  }

  /** Queue relationship changes in the caller's transaction (for other platform services). */
  enqueue(c: PoolClient, tenantId: string, writes: readonly Tuple[], deletes: readonly Tuple[]): Promise<void> {
    return enqueue(c, tenantId, writes, deletes);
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
    const mark = (await this.db.owner.query<{ id: string | null }>('SELECT max(id)::text AS id FROM ew.authz_changes')).rows[0]?.id ?? null;
    if (mark === null) return { applied: 0, pending: 0 };
    let applied = 0;
    for (;;) {
      const waiting = await this.pendingThrough(mark);
      if (waiting === 0) return { applied, pending: 0 };
      const left = until - Date.now();
      if (left <= 0) return { applied, pending: waiting, error: `Not all changes applied within ${String(waitMs)} ms` };
      const r = await this.applyQueued(200, left);
      applied += r.applied;
      if (r.error !== undefined) return { applied, pending: await this.pendingThrough(mark), error: r.error };
    }
  }

  private async pendingThrough(mark: string): Promise<number> {
    return Number(
      (await this.db.owner.query<{ n: string }>('SELECT count(*) AS n FROM ew.authz_changes WHERE applied_at IS NULL AND id <= $1', [mark]))
        .rows[0]?.n ?? 0,
    );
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
    const c = await this.db.owner.connect();
    let applied = 0;
    try {
      await c.query('BEGIN');
      if (waitMs === undefined) {
        const locked = (await c.query<{ ok: boolean }>('SELECT pg_try_advisory_xact_lock(7465747) AS ok')).rows[0]?.ok;
        if (!locked) {
          await c.query('ROLLBACK');
          return { applied: 0 };
        }
      } else {
        await c.query(`SET LOCAL lock_timeout = ${String(Math.max(1, Math.ceil(waitMs)))}`);
        try {
          await c.query('SELECT pg_advisory_xact_lock(7465747)');
        } catch (e) {
          if ((e as { code?: string }).code !== '55P03') throw e;
          await c.query('ROLLBACK');
          return { applied: 0, error: `Another process kept the queue for more than ${String(waitMs)} ms` };
        }
      }
      const rows = (
        await c.query<{ id: string; writes: Tuple[]; deletes: Tuple[] }>(
          'SELECT id, writes, deletes FROM ew.authz_changes WHERE applied_at IS NULL ORDER BY id LIMIT $1',
          [batch],
        )
      ).rows;
      let error: string | undefined;
      for (const r of rows) {
        try {
          await this.store.write(r.writes, r.deletes);
          await c.query('UPDATE ew.authz_changes SET applied_at = now(), attempts = attempts + 1, last_error = NULL WHERE id = $1', [r.id]);
          applied++;
        } catch (e) {
          error = e instanceof Error ? e.message : String(e);
          await c.query('UPDATE ew.authz_changes SET attempts = attempts + 1, last_error = $2 WHERE id = $1', [r.id, error.slice(0, 2000)]);
          break;
        }
      }
      await c.query('COMMIT');
      return { applied, ...(error !== undefined ? { error } : {}) };
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      return { applied, error: e instanceof Error ? e.message : String(e), failed: true };
    } finally {
      c.release();
    }
  }

  private async pending(): Promise<number> {
    return Number(
      (await this.db.owner.query<{ n: string }>('SELECT count(*) AS n FROM ew.authz_changes WHERE applied_at IS NULL')).rows[0]?.n ?? 0,
    );
  }

  async roles(tenantId: string): Promise<Role[]> {
    return this.db.withTenant(tenantId, async (c) =>
      (await c.query<RoleRow>('SELECT key, label, description, grants, system, version FROM ew.roles ORDER BY system DESC, key')).rows.map(
        toRole,
      ),
    );
  }

  /**
   * Create a role, or change one (pass the version you read). System roles cannot be changed.
   * Relationship changes are queued with the role and applied before this returns.
   */
  async defineRole(tenantId: string, input: RoleInput, expectedVersion?: number): Promise<Role> {
    const r = roleInputSchema.parse(input);
    const role = await this.db.withTenant(tenantId, async (c) => {
      const cur = (
        await c.query<RoleRow>('SELECT key, label, description, grants, system, version FROM ew.roles WHERE key = $1 FOR UPDATE', [r.key])
      ).rows[0];
      if (cur?.system) throw new DomainError('FORBIDDEN', `The ${cur.label} role is built in and cannot be changed`);
      if (cur && expectedVersion !== cur.version)
        throw new DomainError('CONFLICT', `Role "${r.key}" changed since you read it (now version ${cur.version})`, {
          version: cur.version,
        });
      if (!cur && expectedVersion !== undefined) throw new DomainError('NOT_FOUND', `This workspace has no role "${r.key}"`);
      const before = cur ? grantTuples(tenantId, r.key, grantsSchema.parse(cur.grants)) : [];
      const { writes, deletes } = diffTuples(before, grantTuples(tenantId, r.key, r.grants));
      const row = cur
        ? (
            await c.query<RoleRow>(
              'UPDATE ew.roles SET label = $2, description = $3, grants = $4, version = version + 1 WHERE key = $1 RETURNING key, label, description, grants, system, version',
              [r.key, r.label, r.description, JSON.stringify(r.grants)],
            )
          ).rows[0]
        : (
            await c.query<RoleRow>(
              'INSERT INTO ew.roles (tenant_id, key, label, description, grants) VALUES ($1,$2,$3,$4,$5) RETURNING key, label, description, grants, system, version',
              [tenantId, r.key, r.label, r.description, JSON.stringify(r.grants)],
            )
          ).rows[0];
      await enqueue(c, tenantId, writes, deletes);
      if (!row) throw new Error('role write returned nothing');
      return toRole(row);
    });
    await this.settle();
    return role;
  }

  /** Remove a role nobody holds. System roles stay. */
  async removeRole(tenantId: string, key: string): Promise<void> {
    await this.db.withTenant(tenantId, async (c) => {
      const cur = (
        await c.query<RoleRow>('SELECT key, label, description, grants, system, version FROM ew.roles WHERE key = $1 FOR UPDATE', [key])
      ).rows[0];
      if (!cur) throw new DomainError('NOT_FOUND', `This workspace has no role "${key}"`);
      if (cur.system) throw new DomainError('FORBIDDEN', `The ${cur.label} role is built in and cannot be removed`);
      const held = await c.query('SELECT 1 FROM ew.memberships WHERE tenant_id = $1 AND role = $2 LIMIT 1', [tenantId, key]);
      if (held.rowCount) throw new DomainError('CONFLICT', `People still hold the ${cur.label} role; give them another role first`);
      const agents = await c.query('SELECT 1 FROM ew.agents WHERE tenant_id = $1 AND role = $2 AND revoked_at IS NULL LIMIT 1', [
        tenantId,
        key,
      ]);
      if (agents.rowCount)
        throw new DomainError('CONFLICT', `Agents still hold the ${cur.label} role; revoke them or give them another role first`);
      await c.query('DELETE FROM ew.roles WHERE key = $1', [key]);
      await enqueue(c, tenantId, [], grantTuples(tenantId, key, grantsSchema.parse(cur.grants)));
    });
    await this.settle();
  }

  /** Queue relationship changes in their own transaction and apply them. */
  async enqueueFor(tenantId: string, writes: readonly Tuple[], deletes: readonly Tuple[]): Promise<void> {
    await this.db.withTenant(tenantId, (c) => enqueue(c, tenantId, writes, deletes));
    await this.settle();
  }

  /** The checks for one actor in one workspace. */
  for(tenantId: string, actor: Actor): Access {
    return new Access(this, this.store, tenantId, actor, this.opts.sharedListLimit ?? 1000);
  }
}

async function enqueue(c: PoolClient, tenantId: string, writes: readonly Tuple[], deletes: readonly Tuple[]): Promise<void> {
  if (writes.length + deletes.length === 0) return;
  await c.query('INSERT INTO ew.authz_changes (tenant_id, writes, deletes) VALUES ($1, $2, $3)', [
    tenantId,
    JSON.stringify(writes),
    JSON.stringify(deletes),
  ]);
}

/** The user who owns a record: its creator, or the user an agent created it for. */
export function recordOwner(createdBy: Actor): string | undefined {
  if (createdBy.type === 'user') return createdBy.id;
  if (createdBy.type === 'agent') return createdBy.onBehalfOf;
  return undefined;
}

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

export { OWNER_ROLE };
