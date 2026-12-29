import { sql } from 'kysely';
import type { Migration, Query, TenantDatabase } from '@ew/platform/tenancy';
import {
  checkReason,
  requireCapability,
  type LogEntry,
  type StaffActor,
  type StaffService,
  type SupportGrant,
  type SupportGrants,
} from '@ew/platform/staff';
import type { WorkflowEngine, WorkflowRun } from '@ew/runtime/workflows';
import { DomainError, isUuid, uuidv7, type Clock } from '@ew/shared/utils';
import type { ModuleRegistry, PublisherInfo, VersionDiff, VersionInfo, VersionStatus } from '@ew/runtime/registry';

/** Staff-only notes about a workspace. Never shown to the customer. */
export const CONSOLE_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_console',
    sql: `
CREATE TABLE ew.workspace_notes (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  staff_id uuid NOT NULL REFERENCES ew.staff(id),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL
);
CREATE INDEX workspace_notes_tenant ON ew.workspace_notes (tenant_id, created_at DESC);
`,
  },
];

export interface ClientSummary {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly ownerEmail: string | null;
  readonly ownerName: string | null;
  readonly members: number;
  readonly currency: string;
  readonly timeZone: string;
  /** Sandboxes made from this workspace. */
  readonly sandboxes: number;
  /** Components the workspace defined or changed itself (its own layer), counted, not shown. */
  readonly customizations: number;
  readonly modules: readonly { readonly key: string; readonly version: string }[];
  readonly metadataVersion: number;
  readonly failedRuns7d: number;
  readonly openAccess: number;
  /** The workspace this one is a sandbox of. */
  readonly sandboxOf: string | null;
  readonly suspended: { readonly at: string; readonly reason: string } | null;
  /** The owners asked to delete the workspace; it is deleted on this day unless they cancel (ADR 0034). */
  readonly closing: { readonly requestedAt: string; readonly dueAt: string } | null;
}

export interface ClientNote {
  readonly id: string;
  readonly staffName: string;
  readonly body: string;
  readonly createdAt: string;
}

export interface WorkspaceSetup {
  readonly metadataVersion: number;
  readonly objects: readonly {
    readonly key: string;
    readonly label: string;
    /** The module that defined it, or null for the workspace's own. */
    readonly module: string | null;
    readonly fields: readonly { readonly key: string; readonly type: string }[];
  }[];
  /** How many components of each type the workspace has, and which layer defined them. */
  readonly components: readonly { readonly type: string; readonly count: number }[];
  readonly workflows: readonly { readonly id: string; readonly name: string }[];
  readonly customizations: number;
}

interface ClientRow {
  id: string;
  name: string;
  created_at: Date;
  time_zone: string;
  currency: string | null;
  owner_name: string | null;
  sandboxes: string;
  customizations: number | null;
  suspended_at: Date | null;
  suspended_reason: string | null;
  owner_email: string | null;
  members: string;
  modules: { key: string; version: string }[] | null;
  metadata_version: number | null;
  failed_runs: string;
  open_access: string;
  sandbox_of: string | null;
  deletion_requested_at: Date | null;
  deletion_due_at: Date | null;
}

const toClient = (r: ClientRow): ClientSummary => ({
  id: r.id,
  name: r.name,
  createdAt: new Date(r.created_at).toISOString(),
  ownerEmail: r.owner_email,
  ownerName: r.owner_name,
  members: Number(r.members),
  currency: r.currency ?? 'KES',
  timeZone: r.time_zone,
  sandboxes: Number(r.sandboxes),
  customizations: r.customizations ?? 0,
  modules: r.modules ?? [],
  metadataVersion: r.metadata_version ?? 0,
  failedRuns7d: Number(r.failed_runs),
  openAccess: Number(r.open_access),
  sandboxOf: r.sandbox_of,
  suspended: r.suspended_at ? { at: new Date(r.suspended_at).toISOString(), reason: r.suspended_reason ?? '' } : null,
  closing:
    r.deletion_due_at && r.deletion_requested_at
      ? { requestedAt: new Date(r.deletion_requested_at).toISOString(), dueAt: new Date(r.deletion_due_at).toISOString() }
      : null,
});

/** One row per workspace with what staff see in the clients list; aggregate SQL reads best written out. */
const clientSelect = (now: Date) => sql<ClientRow>`
SELECT t.id, t.name, t.created_at, t.suspended_at, t.suspended_reason, t.time_zone, t.deletion_requested_at, t.deletion_due_at,
  t.settings->'locale'->>'baseCurrency' AS currency,
  (SELECT u.email FROM ew.memberships m JOIN ew.users u ON u.id = m.user_id
     WHERE m.tenant_id = t.id AND m.role = 'owner' ORDER BY m.created_at LIMIT 1) AS owner_email,
  (SELECT u.display_name FROM ew.memberships m JOIN ew.users u ON u.id = m.user_id
     WHERE m.tenant_id = t.id AND m.role = 'owner' ORDER BY m.created_at LIMIT 1) AS owner_name,
  (SELECT count(*) FROM ew.sandboxes s WHERE s.source_id = t.id) AS sandboxes,
  (SELECT jsonb_array_length(wm.tenant_entries) FROM ew.workspace_metadata wm WHERE wm.tenant_id = t.id) AS customizations,
  (SELECT count(*) FROM ew.memberships m WHERE m.tenant_id = t.id) AS members,
  (SELECT mv.snapshot->'modules' FROM ew.metadata_versions mv WHERE mv.tenant_id = t.id ORDER BY mv.version DESC LIMIT 1) AS modules,
  (SELECT wm.version FROM ew.workspace_metadata wm WHERE wm.tenant_id = t.id) AS metadata_version,
  (SELECT count(*) FROM ew.workflow_runs r WHERE r.tenant_id = t.id AND r.status = 'failed' AND r.updated_at > ${new Date(now.getTime() - 7 * 86_400_000)}::timestamptz) AS failed_runs,
  (SELECT count(*) FROM ew.support_grants g WHERE g.tenant_id = t.id AND g.status = 'approved' AND g.expires_at > ${now}::timestamptz) AS open_access,
  (SELECT s.source_id FROM ew.sandboxes s WHERE s.tenant_id = t.id) AS sandbox_of
FROM ew.tenants t`;

export interface ConsoleDeps {
  readonly db: TenantDatabase;
  readonly clock: Clock;
  readonly staff: StaffService;
  readonly grants: SupportGrants;
  readonly registry: ModuleRegistry;
  readonly workflows: WorkflowEngine;
  /** The workspace's resolved components (the platform's cached view). */
  readonly components: (tenantId: string) => Promise<{
    readonly version: number;
    readonly components: ReadonlyMap<
      string,
      { readonly id: string; readonly type: string; readonly props: Readonly<Record<string, unknown>>; readonly definedBy: string }
    >;
  }>;
  /** Called after a workspace is suspended or restored, so this process stops or resumes it at once. */
  readonly suspensionChanged: (tenantId: string) => void;
}

/** A version in the review queue, with its publisher's label and a count of what changed. */
export type QueueItem = VersionInfo & {
  readonly verified: boolean;
  readonly change: {
    readonly against: string | null;
    readonly added: number;
    readonly changed: number;
    readonly removed: number;
    readonly newPermissions: readonly string[];
  };
};

/** A log entry with its target's name, for people to read. */
export type NamedLogEntry = LogEntry & { readonly targetName: string | null };

/**
 * The operator console's services (ADR 0031). Every method takes the acting staff member and
 * checks their role; every write records a log entry in the same transaction.
 */
export class OperatorConsole {
  constructor(private readonly deps: ConsoleDeps) {}

  private now(): Date {
    return this.deps.clock.now();
  }

  /** Names of the workspaces, staff and publishers the entries are about. */
  private async named(entries: readonly LogEntry[]): Promise<NamedLogEntry[]> {
    const ids = (type: string) => [...new Set(entries.filter((e) => e.targetType === type && isUuid(e.targetId)).map((e) => e.targetId))];
    const q = this.deps.db.systemDb;
    const lookup = async (list: string[], read: (list: string[]) => Promise<{ id: string; name: string }[]>) =>
      list.length === 0 ? new Map<string, string>() : new Map((await read(list)).map((r) => [r.id, r.name]));
    const [ws, staff, pubs, accounts, notices] = await Promise.all([
      lookup(ids('workspace'), (l) => q.selectFrom('ew.tenants').select(['id', 'name']).where('id', 'in', l).execute()),
      lookup(ids('staff'), (l) => q.selectFrom('ew.staff').select(['id', 'name']).where('id', 'in', l).execute()),
      lookup(ids('publisher'), (l) => q.selectFrom('ew.registry_publishers').select(['id', 'name']).where('id', 'in', l).execute()),
      lookup(ids('account'), (l) => q.selectFrom('ew.users').select(['id', 'display_name as name']).where('id', 'in', l).execute()),
      lookup(ids('announcement'), (l) => q.selectFrom('ew.announcements').select(['id', 'title as name']).where('id', 'in', l).execute()),
    ]);
    const by: Record<string, Map<string, string>> = { workspace: ws, staff, publisher: pubs, account: accounts, announcement: notices };
    const plain = (e: LogEntry) => (e.targetType === 'module' || e.targetType === 'switch' ? e.targetId : null);
    return entries.map((e) => ({ ...e, targetName: by[e.targetType]?.get(e.targetId) ?? plain(e) }));
  }

  // --- Clients ---------------------------------------------------------------------------------

  async clients(actor: StaffActor, search = ''): Promise<ClientSummary[]> {
    requireCapability(actor.staff.roles, 'clients.read');
    const now = this.now();
    const q = search.trim().slice(0, 120);
    const rows = await sql<ClientRow>`${clientSelect(now)}
      WHERE t.purged_at IS NULL AND (${q} = '' OR t.name ILIKE '%' || ${q} || '%' OR t.id::text = ${q}
         OR EXISTS (SELECT 1 FROM ew.memberships m JOIN ew.users u ON u.id = m.user_id WHERE m.tenant_id = t.id AND u.email ILIKE '%' || ${q} || '%'))
      ORDER BY t.created_at DESC LIMIT 200`.execute(this.deps.db.systemDb);
    return rows.rows.map(toClient);
  }

  private async summary(tenantId: string): Promise<ClientSummary> {
    if (!isUuid(tenantId)) throw new DomainError('NOT_FOUND', 'No such workspace');
    const now = this.now();
    const r = (await sql<ClientRow>`${clientSelect(now)} WHERE t.id = ${tenantId} AND t.purged_at IS NULL`.execute(this.deps.db.systemDb))
      .rows[0];
    if (!r) throw new DomainError('NOT_FOUND', 'No such workspace');
    return toClient(r);
  }

  /** A workspace's facts, notes, support access and what staff did about it. No records. */
  async client(
    actor: StaffActor,
    tenantId: string,
  ): Promise<{ client: ClientSummary; notes: ClientNote[]; access: SupportGrant[]; activity: NamedLogEntry[] }> {
    requireCapability(actor.staff.roles, 'clients.read');
    const client = await this.summary(tenantId);
    const notes = (
      await this.deps.db.systemDb
        .selectFrom('ew.workspace_notes as n')
        .innerJoin('ew.staff as s', 's.id', 'n.staff_id')
        .select(['n.id', 's.name', 'n.body', 'n.created_at'])
        .where('n.tenant_id', '=', tenantId)
        .orderBy('n.created_at', 'desc')
        .limit(200)
        .execute()
    ).map((n) => ({ id: n.id, staffName: n.name, body: n.body, createdAt: new Date(n.created_at).toISOString() }));
    return {
      client,
      notes,
      access: await this.deps.grants.forWorkspace(actor, tenantId),
      activity: await this.named(await this.deps.staff.log.list({ tenantId, limit: 100 })),
    };
  }

  async addNote(actor: StaffActor, tenantId: string, bodyInput: string): Promise<ClientNote> {
    requireCapability(actor.staff.roles, 'clients.notes');
    const body = bodyInput.trim();
    if (body.length === 0 || body.length > 4000)
      throw new DomainError('VALIDATION_FAILED', 'Write a note of up to 4,000 characters', { field: 'body' });
    await this.summary(tenantId);
    const id = uuidv7();
    const at = this.now();
    await this.deps.staff.tx(async (q) => {
      await q
        .insertInto('ew.workspace_notes')
        .values({ id, tenant_id: tenantId, staff_id: actor.staff.id, body, created_at: at })
        .execute();
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action: 'client.note',
        targetType: 'workspace',
        targetId: tenantId,
        // Notes are staff-only: the entry is not tied to the workspace, so its owners do not see it.
        tenantId: null,
        reason: 'Note added',
        detail: { note: id },
        ip: actor.ip ?? null,
      });
    });
    return { id, staffName: actor.staff.name, body, createdAt: at.toISOString() };
  }

  /** Stop every command and workflow of a workspace. Asks for a fresh authenticator code. */
  async suspend(actor: StaffActor, tenantId: string, reasonInput: string, code: string): Promise<ClientSummary> {
    requireCapability(actor.staff.roles, 'clients.suspend');
    const reason = checkReason(reasonInput);
    await this.summary(tenantId);
    await this.deps.staff.confirmCode(actor.staff.id, code);
    await this.deps.staff.tx(async (q) => {
      const r = await q
        .updateTable('ew.tenants')
        .set({ suspended_at: this.now(), suspended_reason: reason })
        .where('id', '=', tenantId)
        .where('suspended_at', 'is', null)
        .executeTakeFirst();
      if (r.numUpdatedRows === 0n) throw new DomainError('CONFLICT', 'This workspace is suspended already');
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action: 'client.suspend',
        targetType: 'workspace',
        targetId: tenantId,
        tenantId,
        reason,
        ip: actor.ip ?? null,
      });
    });
    this.deps.suspensionChanged(tenantId);
    return this.summary(tenantId);
  }

  async restore(actor: StaffActor, tenantId: string, reasonInput: string): Promise<ClientSummary> {
    requireCapability(actor.staff.roles, 'clients.suspend');
    const reason = checkReason(reasonInput);
    await this.summary(tenantId);
    await this.deps.staff.tx(async (q) => {
      const r = await q
        .updateTable('ew.tenants')
        .set({ suspended_at: null, suspended_reason: null })
        .where('id', '=', tenantId)
        .where('suspended_at', 'is not', null)
        .executeTakeFirst();
      if (r.numUpdatedRows === 0n) throw new DomainError('CONFLICT', 'This workspace is not suspended');
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action: 'client.restore',
        targetType: 'workspace',
        targetId: tenantId,
        tenantId,
        reason,
        ip: actor.ip ?? null,
      });
    });
    this.deps.suspensionChanged(tenantId);
    return this.summary(tenantId);
  }

  // --- Inside a workspace, under a grant the owners approved ------------------------------------

  async setup(actor: StaffActor, tenantId: string): Promise<WorkspaceSetup> {
    return this.deps.grants.read(actor, tenantId, 'setup', async () => {
      const view = await this.deps.components(tenantId);
      const all = [...view.components.values()];
      const byType = new Map<string, number>();
      for (const c of all) byType.set(c.type, (byType.get(c.type) ?? 0) + 1);
      const fields = all.filter((c) => c.type === 'field');
      const text = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback);
      return {
        metadataVersion: view.version,
        objects: all
          .filter((c) => c.type === 'object')
          .map((o) => {
            const key = text(o.props['key'], o.id);
            return {
              key,
              label: text(o.props['labelPlural'], key),
              module: o.definedBy.startsWith('module:') ? (o.definedBy.slice('module:'.length).split('@')[0] ?? null) : null,
              fields: fields
                .filter((f) => f.props['object'] === key)
                .map((f) => ({ key: text(f.props['key'], f.id), type: text(f.props['type'], 'unknown') })),
            };
          })
          .sort((a, b) => a.key.localeCompare(b.key)),
        components: [...byType.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => a.type.localeCompare(b.type)),
        workflows: all.filter((c) => c.type === 'workflow').map((w) => ({ id: w.id, name: text(w.props['name'], w.id) })),
        customizations: all.filter((c) => c.definedBy === 'tenant').length,
      };
    });
  }

  async runs(actor: StaffActor, tenantId: string, status?: 'failed' | 'running' | 'waiting' | 'completed'): Promise<WorkflowRun[]> {
    return this.deps.grants.read(actor, tenantId, status ? `runs (${status})` : 'runs', () =>
      this.deps.workflows.history.list(tenantId, { ...(status ? { status } : {}), limit: 100 }),
    );
  }

  async requestAccess(actor: StaffActor, tenantId: string, input: { reason: string; hours: number }): Promise<SupportGrant> {
    return this.deps.grants.request(actor, tenantId, input);
  }

  /** The staff member's own requests and grants, with each workspace's name. */
  async myAccess(actor: StaffActor): Promise<(SupportGrant & { readonly workspaceName: string })[]> {
    const mine = await this.deps.grants.mine(actor);
    if (mine.length === 0) return [];
    const names = new Map(
      (
        await this.deps.db.systemDb
          .selectFrom('ew.tenants')
          .select(['id', 'name'])
          .where('id', 'in', [...new Set(mine.map((g) => g.tenantId))])
          .execute()
      ).map((r) => [r.id, r.name]),
    );
    return mine.map((g) => ({ ...g, workspaceName: names.get(g.tenantId) ?? '' }));
  }

  // --- Modules -----------------------------------------------------------------------------

  /** Versions of a status, each with its publisher's label and what changed since the last approved one. */
  async queue(actor: StaffActor, status: VersionStatus | 'featured' = 'waiting'): Promise<QueueItem[]> {
    requireCapability(actor.staff.roles, 'modules.review');
    const versions =
      status === 'featured'
        ? (await this.deps.registry.queue('approved')).filter((v) => v.featured)
        : await this.deps.registry.queue(status);
    const verified = new Map((await this.deps.registry.publishers()).map((p) => [p.name, p.verified]));
    return Promise.all(
      versions.map(async (v) => {
        const d = await this.deps.registry.diff(v.key, v.version);
        return {
          ...v,
          verified: verified.get(v.publisher) === true,
          change: {
            against: d.against,
            added: d.added.length,
            changed: d.changed.length,
            removed: d.removed.length,
            newPermissions: d.newPermissions,
          },
        };
      }),
    );
  }

  /** Workspaces that have the module installed, at any version. */
  private async installs(key: string): Promise<number> {
    const r = (
      await sql<{ n: string }>`
        SELECT count(*) AS n FROM ew.tenants t
         WHERE EXISTS (SELECT 1 FROM ew.metadata_versions mv
           WHERE mv.tenant_id = t.id AND mv.version = (SELECT max(version) FROM ew.metadata_versions x WHERE x.tenant_id = t.id)
             AND mv.snapshot->'modules' @> jsonb_build_array(jsonb_build_object('key', ${key}::text)))`.execute(this.deps.db.systemDb)
    ).rows[0];
    return Number(r?.n ?? 0);
  }

  async version(
    actor: StaffActor,
    key: string,
    version: string,
  ): Promise<{ version: VersionInfo; diff: VersionDiff; history: VersionInfo[]; installs: number; publisher: PublisherInfo | null }> {
    requireCapability(actor.staff.roles, 'modules.review');
    const all = await this.deps.registry.queue('waiting');
    const found =
      all.find((v) => v.key === key && v.version === version) ??
      (await Promise.all((['approved', 'rejected', 'pulled'] as const).map((s) => this.deps.registry.queue(s))))
        .flat()
        .find((v) => v.key === key && v.version === version);
    if (!found) throw new DomainError('NOT_FOUND', `No ${key} ${version}`);
    const history = (await Promise.all((['approved', 'rejected', 'pulled', 'waiting'] as const).map((s) => this.deps.registry.queue(s))))
      .flat()
      .filter((v) => v.publisher === found.publisher && !(v.key === key && v.version === version))
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
      .slice(0, 50);
    const publisher = (await this.deps.registry.publishers()).find((p) => p.name === found.publisher) ?? null;
    return { version: found, diff: await this.deps.registry.diff(key, version), history, installs: await this.installs(key), publisher };
  }

  private async review(
    actor: StaffActor,
    action: 'approve' | 'reject' | 'pull',
    key: string,
    version: string,
    reasonInput: string,
    code?: string,
  ): Promise<void> {
    requireCapability(actor.staff.roles, 'modules.review');
    const reason = checkReason(reasonInput);
    if (action === 'pull') await this.deps.staff.confirmCode(actor.staff.id, code ?? '');
    await this.deps.staff.tx(async (q) => {
      if (action === 'approve') await this.deps.registry.approve(q, actor.staff.id, key, version);
      else if (action === 'reject') await this.deps.registry.reject(q, actor.staff.id, key, version, reason);
      else await this.deps.registry.pull(q, actor.staff.id, key, version, reason);
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action: `module.${action}`,
        targetType: 'module',
        targetId: `${key}@${version}`,
        reason,
        ip: actor.ip ?? null,
      });
    });
    this.deps.registry.reviewCommitted();
  }

  approve(actor: StaffActor, key: string, version: string, reason: string): Promise<void> {
    return this.review(actor, 'approve', key, version, reason);
  }

  reject(actor: StaffActor, key: string, version: string, reason: string): Promise<void> {
    return this.review(actor, 'reject', key, version, reason);
  }

  pull(actor: StaffActor, key: string, version: string, reason: string, code: string): Promise<void> {
    return this.review(actor, 'pull', key, version, reason, code);
  }

  async feature(actor: StaffActor, key: string, featured: boolean, reasonInput: string): Promise<void> {
    requireCapability(actor.staff.roles, 'publishers.manage');
    const reason = checkReason(reasonInput);
    await this.deps.staff.tx(async (q) => {
      await this.deps.registry.setFeatured(q, key, featured);
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action: featured ? 'module.feature' : 'module.unfeature',
        targetType: 'module',
        targetId: key,
        reason,
        ip: actor.ip ?? null,
      });
    });
    this.deps.registry.reviewCommitted();
  }

  // --- Publishers ------------------------------------------------------------------------------

  async publishers(actor: StaffActor): Promise<PublisherInfo[]> {
    requireCapability(actor.staff.roles, 'publishers.manage');
    return this.deps.registry.publishers();
  }

  async publisher(
    actor: StaffActor,
    id: string,
  ): Promise<{ publisher: PublisherInfo; versions: VersionInfo[]; activity: NamedLogEntry[] }> {
    requireCapability(actor.staff.roles, 'publishers.manage');
    if (!isUuid(id)) throw new DomainError('NOT_FOUND', 'No such publisher');
    return {
      publisher: await this.deps.registry.publisher(id),
      versions: await this.deps.registry.publisherVersions(id),
      activity: await this.named(await this.deps.staff.log.list({ targetId: id, limit: 100 })),
    };
  }

  private async publisherChange<T>(
    actor: StaffActor,
    publisherId: string,
    action: string,
    reasonInput: string,
    fn: (q: Query) => Promise<T>,
    code?: string,
  ): Promise<T> {
    requireCapability(actor.staff.roles, 'publishers.manage');
    const reason = checkReason(reasonInput);
    if (code !== undefined) await this.deps.staff.confirmCode(actor.staff.id, code);
    const out = await this.deps.staff.tx(async (q) => {
      const r = await fn(q);
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action,
        targetType: 'publisher',
        targetId: publisherId,
        reason,
        ip: actor.ip ?? null,
      });
      return r;
    });
    this.deps.registry.reviewCommitted();
    return out;
  }

  async invitePublisher(actor: StaffActor, input: { name: string; ownerEmail: string; reason: string }): Promise<PublisherInfo> {
    requireCapability(actor.staff.roles, 'publishers.manage');
    const reason = checkReason(input.reason);
    return this.deps.staff.tx(async (q) => {
      const p = await this.deps.registry.createPublisher(q, actor.staff.id, input);
      await this.deps.staff.record(q, {
        staffId: actor.staff.id,
        action: 'publisher.invite',
        targetType: 'publisher',
        targetId: p.id,
        reason,
        detail: { name: p.name, ownerEmail: input.ownerEmail.trim().toLowerCase() },
        ip: actor.ip ?? null,
      });
      return p;
    });
  }

  endorse(actor: StaffActor, publisherId: string, reason: string): Promise<PublisherInfo> {
    return this.publisherChange(actor, publisherId, 'publisher.endorse', reason, (q) =>
      this.deps.registry.endorse(q, actor.staff.id, publisherId),
    );
  }

  unverify(actor: StaffActor, publisherId: string, reason: string): Promise<PublisherInfo> {
    return this.publisherChange(actor, publisherId, 'publisher.unverify', reason, (q) => this.deps.registry.unverify(q, publisherId));
  }

  suspendPublisher(actor: StaffActor, publisherId: string, reason: string, code: string): Promise<PublisherInfo> {
    return this.publisherChange(
      actor,
      publisherId,
      'publisher.suspend',
      reason,
      (q) => this.deps.registry.suspendPublisher(q, publisherId, checkReason(reason)),
      code,
    );
  }

  restorePublisher(actor: StaffActor, publisherId: string, reason: string): Promise<PublisherInfo> {
    return this.publisherChange(actor, publisherId, 'publisher.restore', reason, (q) =>
      this.deps.registry.restorePublisher(q, publisherId),
    );
  }

  revokeKey(actor: StaffActor, publisherId: string, keyId: string, reason: string, code: string): Promise<void> {
    return this.publisherChange(
      actor,
      publisherId,
      'publisher.revokeKey',
      reason,
      (q) => this.deps.registry.revokePublisherKey(q, publisherId, keyId),
      code,
    );
  }

  // --- Log ---------------------------------------------------------------------------------

  /** Owners read the whole log; everyone else reads their own entries. */
  async log(
    actor: StaffActor,
    filter: { staffId?: string; tenantId?: string; action?: string; targetId?: string; before?: number; limit?: number },
  ): Promise<NamedLogEntry[]> {
    const all = actor.staff.roles.includes('owner');
    return this.named(await this.deps.staff.log.list({ ...filter, ...(all ? {} : { staffId: actor.staff.id }) }));
  }

  async logCsv(actor: StaffActor, filter: { staffId?: string; tenantId?: string; action?: string }): Promise<string> {
    requireCapability(actor.staff.roles, 'log.readAll');
    return this.deps.staff.log.csv(filter);
  }

  async verifyLog(actor: StaffActor): ReturnType<StaffService['log']['verify']> {
    requireCapability(actor.staff.roles, 'log.readAll');
    return this.deps.staff.log.verify();
  }
}
