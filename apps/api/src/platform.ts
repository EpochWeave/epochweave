import { buildSchema, type GraphQLSchema } from 'graphql';
import type { Layer } from '@ew/shared/contracts';
import { ChangePipeline, PgMetadataStore, type ModuleLayers } from '@ew/platform/change-pipeline';
import { AccessControl, AUTHZ_MIGRATIONS, OpenFgaStore, type RelationshipStore } from '@ew/platform/authz';
import {
  agentCommands,
  CommandBus,
  CommandRegistry,
  memberCommands,
  metadataCommands,
  recordCommands,
  roleCommands,
  type RecordRulesPort,
} from '@ew/platform/commands';
import { metadataStorage, objectModels, RecordRepository, type ObjectModel } from '@ew/platform/data';
import { graphqlPlan, mcpTools, openApi, type GraphqlPlan, type McpTool } from '@ew/platform/api-gen';
import { IDENTITY_MIGRATIONS, IdentityService } from '@ew/platform/identity';
import { EVENTS_MIGRATIONS } from '@ew/platform/events';
import { resolveLayers } from '@ew/platform/layering';
import { PLATFORM_MIGRATIONS, TenantDatabase } from '@ew/platform/tenancy';
import { RecordRules } from '@ew/runtime/flows';
import { DirectoryModuleSource, registryModuleLayers } from '@ew/runtime/module-host';
import { createNodeEngine, type Engine } from '@ew/kernel';
import { systemClock, type Clock } from '@ew/shared/utils';

export interface WorkspaceView {
  readonly version: number;
  readonly models: ReadonlyMap<string, ObjectModel>;
  /** Status flows and validation models of this metadata version. */
  readonly rules: RecordRules;
  readonly graphql: GraphqlPlan & { readonly schema: GraphQLSchema };
}

/** Everything the API needs, wired once. Framework-free so it can be tested and reused by other shells. */
export interface Platform {
  readonly db: TenantDatabase;
  readonly access: AccessControl;
  readonly identity: IdentityService;
  readonly bus: CommandBus;
  readonly registry: CommandRegistry;
  readonly mcpTools: McpTool[];
  readonly openApi: Record<string, unknown>;
  /** The workspace's resolved objects and GraphQL schema, cached per metadata version. */
  workspace(tenantId: string): Promise<WorkspaceView>;
  close(): Promise<void>;
}

export interface PlatformParams {
  readonly ownerUrl: string;
  readonly appUrl: string;
  readonly registryDir: string;
  /** OpenFGA to connect to, or a ready relationship store. */
  readonly openFga:
    { readonly apiUrl: string; readonly storeName: string; readonly apiToken?: string } | { readonly store: RelationshipStore };
  readonly clock?: Clock;
  readonly engine?: Engine;
}

export async function createPlatform(params: PlatformParams): Promise<Platform> {
  const clock = params.clock ?? systemClock;
  const db = TenantDatabase.fromUrls(params.ownerUrl, params.appUrl);
  await db.migrate([...PLATFORM_MIGRATIONS, ...IDENTITY_MIGRATIONS, ...EVENTS_MIGRATIONS, ...AUTHZ_MIGRATIONS]);
  const relationships = 'store' in params.openFga ? params.openFga.store : await OpenFgaStore.connect(params.openFga);
  const access = new AccessControl(db, relationships);
  const identity = new IdentityService(db, clock, access.identityHooks());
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
    const { components } = resolveLayers(layers);
    const models = objectModels(components);
    const plan = graphqlPlan(models);
    const view: WorkspaceView = {
      version: meta.version,
      models,
      rules: new RecordRules(components, engine, clock),
      graphql: { ...plan, schema: buildSchema(plan.sdl) },
    };
    cache.set(tenantId, view);
    return view;
  }

  // The workspace's flows and validation models, for the record commands.
  const rulesOf = async (tenantId: string): Promise<RecordRules> => (await workspace(tenantId)).rules;
  const rulesPort: RecordRulesPort = {
    prepareCreate: async (ctx, m, values) => (await rulesOf(ctx.tenantId)).prepareCreate(m.object.key, m.fields, values),
    checkUpdate: async (ctx, m, current, changes) => {
      (await rulesOf(ctx.tenantId)).checkUpdate(m.object.key, m.fields, current.values, changes);
    },
    options: async (ctx, m, r) =>
      (await rulesOf(ctx.tenantId)).options(m.object.key, m.fields, r.values, (roles) => ctx.access.holdsAnyRole(roles)),
    transition: async (ctx, m, r, event, field) =>
      (await rulesOf(ctx.tenantId)).transition(m.object.key, m.fields, r.values, event, (roles) => ctx.access.holdsAnyRole(roles), field),
  };

  const registry = new CommandRegistry().register(
    ...recordCommands({ repo, models: async (tenantId) => (await workspace(tenantId)).models, rules: rulesPort }),
    ...metadataCommands({ pipeline }),
    ...roleCommands({ roles: access }),
    ...memberCommands({ members: identity, roles: access }),
    ...agentCommands({ agents: identity, roles: access }),
  );
  return {
    db,
    access,
    identity,
    bus: new CommandBus(registry),
    registry,
    mcpTools: mcpTools(registry),
    openApi: openApi(registry, { title: 'EpochWeave API', version: '1' }),
    workspace,
    close: () => db.close(),
  };
}
