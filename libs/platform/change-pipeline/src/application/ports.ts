import type { Actor, ChangeSetInput, Layer, LayerEntry, ModuleEventContract } from '@ew/shared/contracts';
import type { ResolvedComponent } from '@ew/platform/layering';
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
  /**
   * Why a version was withdrawn from the marketplace (ADR 0030), or undefined. A withdrawn version
   * stays loadable for workspaces that have it, but is refused for new installs and upgrades.
   */
  withdrawn?(key: string, version: string): Promise<string | undefined>;
  /** Keys of modules that require `key` among the planned set. */
  requiredBy(key: string, planned: readonly PlannedModule[]): Promise<string[]>;
  /** Events the planned modules publish, and the ones each listens to ("<module>.<name>@<version>"). */
  events?(
    planned: readonly PlannedModule[],
  ): Promise<{ publishes: ModuleEventContract[]; subscribes: { module: string; event: string }[] }>;
}

/** Durable storage of workspace metadata versions. Postgres in production; memory in tests. */
export interface MetadataStore {
  load(tenantId: string): Promise<WorkspaceMetadata>;
  /** Store the next version. Fails with VERSION_CONFLICT unless the current version is `expectedVersion`. */
  /** `recalculate`: objects whose existing records are worked out again, noted in the same transaction. */
  commit(next: WorkspaceMetadata, expectedVersion: number, record: MetadataVersion, recalculate?: readonly string[]): Promise<void>;
  history(tenantId: string): Promise<MetadataVersion[]>;
}

/**
 * Record storage that follows the metadata (implemented by @ew/platform/data). Checked with every
 * change set; applied before the new metadata version is stored, so data never lags metadata.
 */
export interface StoragePort {
  /** Reasons the storage could not follow these components (e.g. a type change needing a data migration). */
  check(tenantId: string, components: ReadonlyMap<string, ResolvedComponent>): Promise<string[]>;
  /** Bring storage in line. Destructive steps run only when approved. */
  apply(tenantId: string, components: ReadonlyMap<string, ResolvedComponent>, options: { approveDestructive: boolean }): Promise<void>;
}
