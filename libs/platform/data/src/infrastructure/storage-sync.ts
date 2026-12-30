import type { ResolvedComponent } from '@ew/platform/layering';
import { objectModels } from '../domain/object-model';
import { StorageError, type TableSpec } from '../domain/storage';
import type { RecordTables } from './schema-sync';

function tables(components: ReadonlyMap<string, ResolvedComponent>): TableSpec[] {
  return [...objectModels(components).values()].map((m) => m.table);
}

/**
 * Storage that follows metadata, for the change pipeline (structurally its StoragePort):
 * `check` plans without changing anything; `apply` has the owner of the tables run the plan.
 */
export function metadataStorage(records: RecordTables): {
  check(tenantId: string, components: ReadonlyMap<string, ResolvedComponent>): Promise<string[]>;
  apply(tenantId: string, components: ReadonlyMap<string, ResolvedComponent>, options: { approveDestructive: boolean }): Promise<void>;
} {
  return {
    async check(tenantId, components) {
      let desired: TableSpec[];
      try {
        desired = tables(components);
      } catch (e) {
        if (e instanceof StorageError) return [e.message];
        throw e;
      }
      return [...(await records.blocked(tenantId, desired))];
    },
    async apply(tenantId, components, options) {
      await records.sync(tenantId, tables(components), options);
    },
  };
}
