import { buildSchema, type GraphQLSchema } from 'graphql';
import type { Layer } from '@ew/shared/contracts';
import { ChangePipeline, PgMetadataStore, type ModuleLayers } from '@ew/platform/change-pipeline';
import { CommandBus, CommandRegistry, metadataCommands, recordCommands } from '@ew/platform/commands';
import { metadataStorage, objectModels, RecordRepository, type ObjectModel } from '@ew/platform/data';
import { graphqlPlan, mcpTools, openApi, type GraphqlPlan, type McpTool } from '@ew/platform/api-gen';
import { IDENTITY_MIGRATIONS, IdentityService } from '@ew/platform/identity';
import { EVENTS_MIGRATIONS } from '@ew/platform/events';
import { resolveLayers } from '@ew/platform/layering';
import { PLATFORM_MIGRATIONS, TenantDatabase } from '@ew/platform/tenancy';
import { DirectoryModuleSource, registryModuleLayers } from '@ew/runtime/module-host';
import { createNodeEngine, type Engine } from '@ew/kernel';
import { systemClock, type Clock } from '@ew/shared/utils';

export interface WorkspaceView {
  readonly version: number;
  readonly models: ReadonlyMap<string, ObjectModel>;
  readonly graphql: GraphqlPlan & { readonly schema: GraphQLSchema };
}

/** Everything the API needs, wired once. Framework-free so it can be tested and reused by other shells. */
export interface Platform {
  readonly db: TenantDatabase;
  readonly identity: IdentityService;
  readonly bus: CommandBus;
  readonly registry: CommandRegistry;
  readonly mcpTools: McpTool[];
  readonly openApi: Record<string, unknown>;
  /** The workspace's resolved objects and GraphQL schema, cached per metadata version. */
  workspace(tenantId: string): Promise<WorkspaceView>;
  close(): Promise<void>;
}

export async function createPlatform(params: {
  ownerUrl: string;
  appUrl: string;
  registryDir: string;
  clock?: Clock;
  engine?: Engine;
}): Promise<Platform> {
  const clock = params.clock ?? systemClock;
  const db = TenantDatabase.fromUrls(params.ownerUrl, params.appUrl);
  await db.migrate([...PLATFORM_MIGRATIONS, ...IDENTITY_MIGRATIONS, ...EVENTS_MIGRATIONS]);
  const engine = params.engine ?? (await createNodeEngine());
  const modules: ModuleLayers = registryModuleLayers(new DirectoryModuleSource(params.registryDir));
  const store = new PgMetadataStore(db);
  const pipeline = new ChangePipeline({ store, modules, engine, clock, storage: metadataStorage(db) });
  const repo = new RecordRepository(db, clock);

  const cache = new Map<string, WorkspaceView>();
  async function workspace(tenantId: string): Promise<WorkspaceView> {
    const meta = await store.load(tenantId);
    const hit = cache.get(tenantId);
    if (hit?.version === meta.version) return hit;
    const planned = await modules.plan(meta.requested);
    const layers: Layer[] = [
      { id: 'platform', kind: 'platform', entries: [] },
      ...(await Promise.all(planned.map((m) => modules.layer(m)))),
      { id: 'tenant', kind: 'tenant', entries: [...meta.tenantEntries] },
    ];
    const models = objectModels(resolveLayers(layers).components);
    const plan = graphqlPlan(models);
    const view: WorkspaceView = { version: meta.version, models, graphql: { ...plan, schema: buildSchema(plan.sdl) } };
    cache.set(tenantId, view);
    return view;
  }

  const registry = new CommandRegistry().register(
    ...recordCommands({ repo, models: async (tenantId) => (await workspace(tenantId)).models }),
    ...metadataCommands({ pipeline }),
  );
  return {
    db,
    identity: new IdentityService(db, clock),
    bus: new CommandBus(registry),
    registry,
    mcpTools: mcpTools(registry),
    openApi: openApi(registry, { title: 'EpochWeave API', version: '1' }),
    workspace,
    close: () => db.close(),
  };
}
