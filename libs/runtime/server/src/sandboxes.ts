import type { SandboxPort, SandboxSummary } from '@ew/platform/commands';
import { promotionPlan, type ChangePipeline, type MetadataSide, type MetadataStore, type ModuleLayers } from '@ew/platform/change-pipeline';
import type { IdentityService } from '@ew/platform/identity';
import type { TenantDatabase } from '@ew/platform/tenancy';
import type { Actor, ChangeOp } from '@ew/shared/contracts';
import { DomainError, uuidv7 } from '@ew/shared/utils';

/** Records over this many in total are not copied into a sandbox (ADR 0029). */
export const SANDBOX_MAX_RECORDS = 200_000;

interface Row {
  tenant_id: string;
  source_id: string;
  base_version: number;
  base: MetadataSide;
  copied_records: boolean;
  created_by: string;
  created_at: Date;
  promoted_at: Date | null;
  promoted_version: number | null;
}

/**
 * Sandboxes (ADR 0029): a sandbox is a workspace made from another's metadata, settings and,
 * optionally, records. What changes there is promoted back through the change pipeline.
 */
export class Sandboxes implements SandboxPort {
  constructor(
    private readonly deps: {
      readonly db: TenantDatabase;
      readonly identity: IdentityService;
      readonly pipeline: ChangePipeline;
      readonly store: MetadataStore;
      readonly modules: ModuleLayers;
      /** Waits until permission changes (the new owner) are readable. */
      readonly settle: () => Promise<unknown>;
    },
  ) {}

  /** A workspace's modules (asked and planned) and its own layer, now. */
  private async side(tenantId: string): Promise<MetadataSide & { readonly version: number }> {
    const meta = await this.deps.store.load(tenantId);
    const modules = meta.requested.length > 0 ? await this.deps.modules.plan(meta.requested) : [];
    return { version: meta.version, requested: [...meta.requested], modules, tenantEntries: [...meta.tenantEntries] };
  }

  private async row(sourceId: string, sandboxId: string): Promise<Row> {
    const r = await this.deps.db.withTenant(
      sourceId,
      async (c) =>
        (await c.query<Row>('SELECT * FROM ew.sandboxes WHERE tenant_id = $1 AND source_id = $2', [sandboxId, sourceId])).rows[0],
    );
    if (!r) throw new DomainError('NOT_FOUND', 'No such sandbox of this workspace');
    return r;
  }

  private async name(tenantId: string): Promise<string> {
    return (await this.deps.db.app.query<{ name: string }>('SELECT name FROM ew.tenants WHERE id = $1', [tenantId])).rows[0]?.name ?? '';
  }

  async list(sourceId: string): Promise<SandboxSummary[]> {
    const rows = await this.deps.db.withTenant(
      sourceId,
      async (c) =>
        (
          await c.query<Row & { name: string }>(
            'SELECT s.*, t.name FROM ew.sandboxes s JOIN ew.tenants t ON t.id = s.tenant_id WHERE s.source_id = $1 ORDER BY s.created_at DESC',
            [sourceId],
          )
        ).rows,
    );
    const people = new Map(
      (
        await this.deps.db.app.query<{ id: string; display_name: string }>(
          'SELECT id, display_name FROM ew.users WHERE id = ANY($1::uuid[])',
          [[...new Set(rows.map((r) => r.created_by))]],
        )
      ).rows.map((u) => [u.id, u.display_name]),
    );
    return rows.map((r) => ({
      id: r.tenant_id,
      name: r.name,
      createdAt: new Date(r.created_at).toISOString(),
      createdBy: people.has(r.created_by) ? { id: r.created_by, name: people.get(r.created_by) ?? '' } : null,
      copiedRecords: r.copied_records,
      baseVersion: r.base_version,
      promotedAt: r.promoted_at ? new Date(r.promoted_at).toISOString() : null,
      promotedVersion: r.promoted_version,
    }));
  }

  async current(tenantId: string): Promise<{ sourceId: string; sourceName: string; baseVersion: number; createdAt: string } | null> {
    const r = await this.deps.db.withTenant(
      tenantId,
      async (c) => (await c.query<Row>('SELECT * FROM ew.sandboxes WHERE tenant_id = $1', [tenantId])).rows[0],
    );
    if (!r) return null;
    return {
      sourceId: r.source_id,
      sourceName: await this.name(r.source_id),
      baseVersion: r.base_version,
      createdAt: new Date(r.created_at).toISOString(),
    };
  }

  async create(sourceId: string, actor: Actor, nameInput: string, copyRecords: boolean): Promise<{ id: string; name: string }> {
    const owner = actor.type === 'user' ? actor.id : actor.type === 'agent' ? actor.onBehalfOf : undefined;
    if (owner === undefined) throw new DomainError('FORBIDDEN', 'Only a person, or an agent for a person, makes a sandbox');
    if (await this.current(sourceId)) throw new DomainError('CONFLICT', 'A sandbox cannot have sandboxes of its own');
    const base = await this.side(sourceId);
    const id = uuidv7();
    const m = await this.deps.identity.createWorkspace({ id: owner }, nameInput, id);
    try {
      await this.deps.settle();
      await this.deps.db.withTenant(sourceId, (c) =>
        c.query(
          'INSERT INTO ew.sandboxes (tenant_id, source_id, base_version, base, copied_records, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
          [
            id,
            sourceId,
            base.version,
            JSON.stringify({ requested: base.requested, modules: base.modules, tenantEntries: base.tenantEntries }),
            copyRecords,
            owner,
          ],
        ),
      );
      // The same modules, pinned to the versions the workspace runs, and its own layer, as version 1.
      const planned = new Map(base.modules.map((p) => [p.key, p.version]));
      const ops: ChangeOp[] = [
        ...base.requested.map((r) => {
          const key = r.split('@')[0] ?? r;
          return { op: 'installModule' as const, module: key, version: planned.get(key) ?? r.split('@')[1] ?? '' };
        }),
        ...base.tenantEntries.map((entry) => ({ op: 'upsertEntry' as const, entry })),
      ];
      if (ops.length > 0)
        await this.deps.pipeline.apply(
          id,
          { title: `Copy of ${await this.name(sourceId)} at version ${base.version}`, source: 'user', ops },
          actor,
          0,
        );
      await this.deps.db.app.query(
        'UPDATE ew.tenants t SET settings = s.settings, logo = s.logo, logo_type = s.logo_type, time_zone = s.time_zone FROM ew.tenants s WHERE t.id = $1 AND s.id = $2',
        [id, sourceId],
      );
      await this.deps.db.copyTenantRows(sourceId, id, {
        records: copyRecords,
        ewTables: copyRecords ? ['tenant_rates', 'sequences'] : ['tenant_rates'],
        maxRecords: SANDBOX_MAX_RECORDS,
      });
    } catch (e) {
      // Nothing half-made stays behind.
      await this.deps.db.dropTenant(id).catch(() => undefined);
      throw e;
    }
    return { id, name: m.workspaceName };
  }

  private async plan(
    sourceId: string,
    sandboxId: string,
  ): Promise<{ row: Row; ops: ChangeOp[]; conflicts: string[]; source: { version: number }; sandbox: MetadataSide }> {
    const row = await this.row(sourceId, sandboxId);
    const [sandbox, source] = await Promise.all([this.side(sandboxId), this.side(sourceId)]);
    const { ops, conflicts } = promotionPlan(row.base, sandbox, source);
    return { row, ops, conflicts, source, sandbox };
  }

  async preview(
    sourceId: string,
    sandboxId: string,
  ): Promise<{ ops: ChangeOp[]; conflicts: string[]; report: Awaited<ReturnType<ChangePipeline['check']>> | null }> {
    const { ops, conflicts } = await this.plan(sourceId, sandboxId);
    const report =
      ops.length > 0 && conflicts.length === 0
        ? await this.deps.pipeline.check(sourceId, { title: 'Promote a sandbox', source: 'user', ops })
        : null;
    return { ops, conflicts, report };
  }

  async promote(sourceId: string, sandboxId: string, actor: Actor, approveDestructive: boolean): Promise<{ version: number; ops: number }> {
    const { row, ops, conflicts, source, sandbox } = await this.plan(sourceId, sandboxId);
    if (conflicts.length > 0)
      throw new DomainError('CONFLICT', 'The workspace changed the same things since the sandbox was made; nothing was promoted', {
        conflicts,
      });
    if (ops.length === 0) throw new DomainError('CONFLICT', 'Nothing changed in the sandbox since it was made or last promoted');
    const out = await this.deps.pipeline.apply(
      sourceId,
      { title: `Promote sandbox ${await this.name(sandboxId)}`, source: 'user', ops, approveDestructive },
      actor,
      source.version,
    );
    // What was promoted becomes the new base, so later changes in the sandbox promote on their own.
    await this.deps.db.withTenant(sourceId, (c) =>
      c.query(
        'UPDATE ew.sandboxes SET base = $3, base_version = $4, promoted_at = now(), promoted_version = $4 WHERE tenant_id = $1 AND source_id = $2',
        [
          row.tenant_id,
          sourceId,
          JSON.stringify({ requested: sandbox.requested, modules: sandbox.modules, tenantEntries: sandbox.tenantEntries }),
          out.version,
        ],
      ),
    );
    return { version: out.version, ops: ops.length };
  }

  async remove(sourceId: string, sandboxId: string): Promise<void> {
    await this.row(sourceId, sandboxId);
    await this.deps.db.dropTenant(sandboxId);
  }
}
