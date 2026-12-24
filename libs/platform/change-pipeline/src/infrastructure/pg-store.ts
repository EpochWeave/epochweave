import type { TenantDatabase } from '@ew/platform/tenancy';
import { DomainError } from '@ew/shared/utils';
import type { MetadataStore, MetadataVersion, WorkspaceMetadata } from '../application/ports';

/** Workspace metadata in Postgres, under row-level security, with optimistic concurrency. */
export class PgMetadataStore implements MetadataStore {
  constructor(private readonly db: TenantDatabase) {}

  load(tenantId: string): Promise<WorkspaceMetadata> {
    return this.db.withTenant(tenantId, async (c) => {
      const r = (
        await c.query<{ version: number; requested: string[]; tenant_entries: WorkspaceMetadata['tenantEntries'] }>(
          'SELECT version, requested, tenant_entries FROM ew.workspace_metadata WHERE tenant_id = $1',
          [tenantId],
        )
      ).rows[0];
      return r
        ? { tenantId, version: r.version, requested: r.requested, tenantEntries: r.tenant_entries }
        : { tenantId, version: 0, requested: [], tenantEntries: [] };
    });
  }

  commit(next: WorkspaceMetadata, expectedVersion: number, record: MetadataVersion): Promise<void> {
    return this.db.withTenant(next.tenantId, async (c) => {
      const params = [next.tenantId, next.version, JSON.stringify(next.requested), JSON.stringify(next.tenantEntries)];
      const updated =
        expectedVersion === 0
          ? await c.query(
              'INSERT INTO ew.workspace_metadata (tenant_id, version, requested, tenant_entries) VALUES ($1, $2, $3, $4) ON CONFLICT (tenant_id) DO NOTHING',
              params,
            )
          : await c.query(
              'UPDATE ew.workspace_metadata SET version = $2, requested = $3, tenant_entries = $4 WHERE tenant_id = $1 AND version = $5',
              [...params, expectedVersion],
            );
      if (updated.rowCount !== 1) {
        throw new DomainError('VERSION_CONFLICT', `The workspace is no longer at version ${expectedVersion}; reload and try again`);
      }
      await c.query(
        'INSERT INTO ew.metadata_versions (tenant_id, version, at, actor, title, source, ops, report, snapshot) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [
          record.tenantId,
          record.version,
          record.at,
          JSON.stringify(record.actor),
          record.title,
          record.source,
          JSON.stringify(record.ops),
          JSON.stringify(record.report),
          JSON.stringify(record.snapshot),
        ],
      );
    });
  }

  history(tenantId: string): Promise<MetadataVersion[]> {
    return this.db.withTenant(tenantId, async (c) =>
      (
        await c.query<{
          version: number;
          at: Date;
          actor: MetadataVersion['actor'];
          title: string;
          source: MetadataVersion['source'];
          ops: MetadataVersion['ops'];
          report: MetadataVersion['report'];
          snapshot: MetadataVersion['snapshot'];
        }>(
          'SELECT version, at, actor, title, source, ops, report, snapshot FROM ew.metadata_versions WHERE tenant_id = $1 ORDER BY version',
          [tenantId],
        )
      ).rows.map((r) => ({ tenantId, ...r, at: new Date(r.at).toISOString() })),
    );
  }
}
