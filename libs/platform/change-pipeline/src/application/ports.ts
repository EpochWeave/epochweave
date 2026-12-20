import type { Actor, ChangeSetInput, Layer, LayerEntry } from '@ew/shared/contracts';
import type { ChangeReport } from '../domain/report';

/** The metadata a workspace owns: the modules it asked for and its own layer. */
export interface WorkspaceMetadata {
  readonly tenantId: string;
  /** Monotonic version; every applied change set creates the next one. 0 = empty workspace. */
  readonly version: number;
  /** Modules the workspace asked for: "key" or "key@version". Dependencies are planned. */
  readonly requested: readonly string[];
  readonly tenantEntries: readonly LayerEntry[];
}

/** One applied version, for history, audit and rollback. */
export interface MetadataVersion {
  readonly tenantId: string;
  readonly version: number;
  readonly at: string;
  readonly actor: Actor;
  readonly title: string;
  readonly source: ChangeSetInput['source'];
  readonly ops: ChangeSetInput['ops'];
  readonly report: ChangeReport;
  readonly snapshot: {
    readonly requested: readonly string[];
    readonly modules: readonly PlannedModule[];
    readonly tenantEntries: readonly LayerEntry[];
  };
}

export interface PlannedModule {
  readonly key: string;
  readonly version: string;
}

/** Where module metadata comes from (the module registry). Implemented by the module host. */
export interface ModuleLayers {
  /** Plan versions for the requested modules, dependencies first. Throws with a readable message. */
  plan(requested: readonly string[]): Promise<PlannedModule[]>;
  /** The validated metadata layer of one module version. */
  layer(module: PlannedModule): Promise<Layer>;
  /** Keys of modules that require `key` among the planned set. */
  requiredBy(key: string, planned: readonly PlannedModule[]): Promise<string[]>;
}

/** Durable storage of workspace metadata versions. Postgres in production; memory in tests. */
export interface MetadataStore {
  load(tenantId: string): Promise<WorkspaceMetadata>;
  /** Store the next version. Fails with VERSION_CONFLICT unless the current version is `expectedVersion`. */
  commit(next: WorkspaceMetadata, expectedVersion: number, record: MetadataVersion): Promise<void>;
  history(tenantId: string): Promise<MetadataVersion[]>;
}
