import type { ResolvedComponent } from '@ew/platform/layering';
import { tenantSchema, type TenantDatabase } from '@ew/platform/tenancy';
import { planDdl } from '../domain/ddl';
import { objectModels } from '../domain/object-model';
import { StorageError, type TableSpec } from '../domain/storage';
import { readCatalog, syncSchema } from './schema-sync';

function tables(components: ReadonlyMap<string, ResolvedComponent>): TableSpec[] {
  return [...objectModels(components).values()].map((m) => m.table);
}

/**
 * Storage that follows metadata, for the change pipeline (structurally its StoragePort):
 * `check` plans without changing anything; `apply` runs the plan as the owner role.
 */
export function metadataStorage(db: TenantDatabase): {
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
      const c = await db.owner.connect();
      try {
        return [...planDdl(tenantSchema(tenantId), desired, await readCatalog(c, tenantSchema(tenantId))).blocked];
      } finally {
        c.release();
      }
    },
    async apply(tenantId, components, options) {
      await syncSchema(db, tenantId, tables(components), options);
    },
  };
}
