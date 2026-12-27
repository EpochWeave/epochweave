import { jsonb, type Query, type TenantDatabase } from '@ew/platform/tenancy';
import { DomainError } from '@ew/shared/utils';
import type { MetadataStore, MetadataVersion, WorkspaceMetadata } from '../application/ports';

/** Workspace metadata in Postgres, under row-level security, with optimistic concurrency. */
export class PgMetadataStore implements MetadataStore {
  constructor(
    private readonly db: TenantDatabase,
    /** Notes, in the commit's transaction, the objects whose existing records are worked out again. */
    private readonly requestRecalculation?: (q: Query, version: MetadataVersion, objects: readonly string[]) => Promise<void>,
  ) {}

  /** The current version alone, to see whether a cached copy still holds (0: nothing set up yet). */
  async version(tenantId: string): Promise<number> {
    const r = await this.db.tx(tenantId, (q) =>
      q.selectFrom('ew.workspace_metadata').select('version').where('tenant_id', '=', tenantId).executeTakeFirst(),
    );
    return r?.version ?? 0;
  }

  async load(tenantId: string): Promise<WorkspaceMetadata> {
    const r = await this.db.tx(tenantId, (q) =>
      q
        .selectFrom('ew.workspace_metadata')
        .select(['version', 'requested', 'tenant_entries'])
        .where('tenant_id', '=', tenantId)
        .executeTakeFirst(),
    );
    return r
      ? {
          tenantId,
          version: r.version,
          requested: r.requested as WorkspaceMetadata['requested'],
          tenantEntries: r.tenant_entries as unknown as WorkspaceMetadata['tenantEntries'],
        }
      : { tenantId, version: 0, requested: [], tenantEntries: [] };
  }

  commit(next: WorkspaceMetadata, expectedVersion: number, record: MetadataVersion, recalculate: readonly string[] = []): Promise<void> {
    return this.db.tx(next.tenantId, async (q) => {
      const doc = { version: next.version, requested: jsonb(next.requested), tenant_entries: jsonb(next.tenantEntries) };
      const updated =
        expectedVersion === 0
          ? await q
              .insertInto('ew.workspace_metadata')
              .values({ tenant_id: next.tenantId, ...doc })
              .onConflict((oc) => oc.column('tenant_id').doNothing())
              .executeTakeFirst()
              .then((r) => r.numInsertedOrUpdatedRows ?? 0n)
          : await q
              .updateTable('ew.workspace_metadata')
              .set(doc)
              .where('tenant_id', '=', next.tenantId)
              .where('version', '=', expectedVersion)
              .executeTakeFirst()
              .then((r) => r.numUpdatedRows);
      if (updated !== 1n)
        throw new DomainError('VERSION_CONFLICT', `The workspace is no longer at version ${String(expectedVersion)}; reload and try again`);
      await q
        .insertInto('ew.metadata_versions')
        .values({
          tenant_id: record.tenantId,
          version: record.version,
          at: record.at,
          actor: jsonb(record.actor),
          title: record.title,
          source: record.source,
          ops: jsonb(record.ops),
          report: jsonb(record.report),
          snapshot: jsonb(record.snapshot),
        })
        .execute();
      await this.requestRecalculation?.(q, record, recalculate);
    });
  }

  async history(tenantId: string): Promise<MetadataVersion[]> {
    const rows = await this.db.tx(tenantId, (q) =>
      q
        .selectFrom('ew.metadata_versions')
        .select(['version', 'at', 'actor', 'title', 'source', 'ops', 'report', 'snapshot'])
        .where('tenant_id', '=', tenantId)
        .orderBy('version')
        .execute(),
    );
    return rows.map((r) => ({
      tenantId,
      version: r.version,
      at: new Date(r.at).toISOString(),
      actor: r.actor as unknown as MetadataVersion['actor'],
      title: r.title,
      source: r.source as MetadataVersion['source'],
      ops: r.ops as unknown as MetadataVersion['ops'],
      report: r.report as unknown as MetadataVersion['report'],
      snapshot: r.snapshot as unknown as MetadataVersion['snapshot'],
    }));
  }
}
