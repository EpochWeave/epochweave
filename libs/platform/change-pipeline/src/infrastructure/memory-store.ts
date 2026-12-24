import { DomainError, cloneJson } from '@ew/shared/utils';
import type { MetadataStore, MetadataVersion, WorkspaceMetadata } from '../application/ports';

/** In-memory metadata store with the same concurrency rule as the database one. */
export class MemoryMetadataStore implements MetadataStore {
  private readonly current = new Map<string, WorkspaceMetadata>();
  private readonly versions = new Map<string, MetadataVersion[]>();

  load(tenantId: string): Promise<WorkspaceMetadata> {
    return Promise.resolve(cloneJson(this.current.get(tenantId) ?? { tenantId, version: 0, requested: [], tenantEntries: [] }));
  }

  commit(next: WorkspaceMetadata, expectedVersion: number, record: MetadataVersion): Promise<void> {
    const now = this.current.get(next.tenantId)?.version ?? 0;
    if (now !== expectedVersion) {
      return Promise.reject(
        new DomainError('VERSION_CONFLICT', `The workspace is at version ${now}, not ${expectedVersion}; reload and try again`, {
          current: now,
        }),
      );
    }
    this.current.set(next.tenantId, cloneJson(next));
    this.versions.set(next.tenantId, [...(this.versions.get(next.tenantId) ?? []), cloneJson(record)]);
    return Promise.resolve();
  }

  history(tenantId: string): Promise<MetadataVersion[]> {
    return Promise.resolve(cloneJson(this.versions.get(tenantId) ?? []));
  }
}
