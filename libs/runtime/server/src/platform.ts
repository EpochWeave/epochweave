import { buildSchema, type GraphQLSchema } from 'graphql';
import { z } from 'zod';
import {
  documentPropsSchema,
  scenarioSchema,
  type Actor,
  type DocumentProps,
  type FieldProps,
  type ModelProps,
  type Layer,
  type LayerEntry,
  type ModuleManifest,
  type ReportProps,
  reportPropsSchema,
  type ScenarioInput,
  type ScenarioResult,
} from '@ew/shared/contracts';
import type { ResolvedComponent } from '@ew/platform/layering';
import { ChangePipeline, circleIssues, documentSetup, PgMetadataStore } from '@ew/platform/change-pipeline';
import { AccessControl, OpenFgaStore, type RelationshipStore } from '@ew/platform/authz';
import {
  agentCommands,
  CommandBus,
  CommandRegistry,
  memberCommands,
  metadataCommands,
  moduleCommands,
  reportCommands,
  recordCommands,
  roleCommands,
  workflowCommands,
  connectorCommands,
  workflowBuilderCommands,
  workspaceCommands,
  settingsCommands,
  ratesCommands,
  sandboxCommands,
  connectionCommands,
  viewCommands,
  layoutCommands,
  aiCommands,
  setupCommands,
  notificationCommands,
  dashboardCommands,
  sampleDataCommands,
  fileCommands,
  documentCommands,
  calculationCommands,
  capacityCommands,
  type ReportDeps,
  type AnyCommand,
  type CommandContext,
  type MetadataPipeline,
  type RecordRulesPort,
} from '@ew/platform/commands';
import {
  metadataStorage,
  objectModels,
  CapacityBook,
  PersonalViews,
  PersonalDashboards,
  RecordRepository,
  type ObjectModel,
  type TxReader,
  type WriteGuards,
  ExchangeRates,
  FrankfurterProvider,
  refreshRates,
  type RateProvider,
  type RecordJson,
} from '@ew/platform/data';
import { graphqlPlan, mcpTools, openApi, type GraphqlPlan, type McpTool } from '@ew/platform/api-gen';
import { IdentityService, OidcSignOn, OWNER_ROLE, UserPreferencesStore, type OidcProvider } from '@ew/platform/identity';
import { logMailer, type Mailer } from './mailer';
import { Sandboxes } from './sandboxes';
import { EventBus, EventRegistry, PLATFORM_EVENTS, moduleEventContract } from '@ew/platform/events';
import { resolveLayers } from '@ew/platform/layering';
import { TenantDatabase, WorkspaceSettingsStore } from '@ew/platform/tenancy';
import { DocumentService, drawPdf } from '@ew/platform/documents';
import { FileService, S3Store, type ObjectStore, type S3Settings } from '@ew/platform/files';
import type { SecretBox } from '@ew/platform/secrets';
import {
  Connections,
  ConnectorEngine,
  ConnectorRuntime,
  ConnectorStore,
  checkConnectorDefinition,
  combinedConnectors,
  folderConnectors,
  importApiDescription,
  loadConnectorDir,
  type OAuthApp,
} from '@ew/platform/connections';
import { ConnectorRegistry } from './registry/connector-registry';
import { ConsoleConnectors } from './console/connectors';
import { settingReader, RecordRules, ScenarioRunner, dayIn, sameValue, sequenceFormat, type LinkedRecords } from '@ew/runtime/flows';
import { AiGateway, AiStore, type DirectModel } from '@ew/platform/ai-gateway';
import { WorkflowDrafts, WorkflowEngine, WorkflowTriggers } from '@ew/runtime/workflows';
import { StaffService, SupportGrants } from '@ew/platform/staff';
import { OperatorConsole } from './console/console';
import { lifecycleCommands, supportCommands } from '@ew/platform/commands';
import { ModuleRegistry } from './registry/registry';
import { CodeRunner, PluginHost } from '@ew/runtime/wasm-host';
import { ExtensionRunner, extensionsOf, type ExtensionDeps, type InstalledExtension } from './extensions';
import { httpCall, workflowsPort } from './composition/adapters';
import { ConsoleAccounts } from './console/accounts';
import { PlatformOperations } from './console/platform-ops';
import { validateModule } from '@ew/runtime/module-host';
import { Announcements } from './operations/announcements';
import { refuseShortages } from './operations/capacity';
import { filledFromLinks } from './operations/fill-from';
import { WorkspaceLifecycle } from './operations/lifecycle';
import { PlatformSwitches } from './operations/switches';
import { WorkspaceSetupStore } from './operations/workspace-setup';
import { NotificationStore, Notifier } from './operations/notifications';
import { AssistantThreads } from './operations/assistant-threads';
import { Recalculations, requestRecalculation } from './operations/recalculations';
import { SampleData } from './operations/sample-data';
import { ALL_MIGRATIONS } from './composition/migrations';
import { moduleSources } from './composition/module-sources';
import { suspensionCheck } from './composition/suspension';
import { createNodeEngine, EngineError, type Engine, type ModelDefinition, type ModelElement, type ValueJson } from '@ew/kernel';
import { currencyExponent, DomainError, isoDateInZone, multiplyRound, systemClock, uuidv7, type Clock } from '@ew/shared/utils';

/** A component of the workspace's own that is not saved yet. */
const drafted = (id: string, type: 'model' | 'field', props: ModelProps | FieldProps): ResolvedComponent => ({
  id,
  type,
  props: { ...props },
  ownership: {},
  definedBy: 'tenant',
  propSources: {},
});

const definitionOf = (model: ModelProps): ModelDefinition => ({
  ...(model.outputs ? { outputs: model.outputs } : {}),
  elements: model.elements as unknown as ModelElement[],
});

/** Tries to save a change that others are in the way of. */
const SAVE_ATTEMPTS = 3;
const isDeadlock = (e: unknown): boolean => typeof e === 'object' && e !== null && 'code' in e && e.code === '40P01';

/** How many levels of records sum an object: a line below an invoice below a customer has two. */
function levelsAbove(object: string, rules: RecordRules, models: ReadonlyMap<string, ObjectModel>, below: readonly string[] = []): number {
  const above = rules.summedBy(object, models.get(object)?.fields ?? []).filter((s) => s.target !== object && !below.includes(s.target));
  return above.reduce((most, s) => Math.max(most, 1 + levelsAbove(s.target, rules, models, [...below, object])), 0);
}

export interface WorkspaceView {
  readonly version: number;
  readonly components: ReadonlyMap<string, ResolvedComponent>;
  readonly models: ReadonlyMap<string, ObjectModel>;
  /** Installed modules and their versions. */
  readonly modules: ReadonlyMap<string, string>;
  /** Extensions of the installed modules (Wasm at extension points). */
  readonly extensions: readonly InstalledExtension[];
  /** Status flows and validation models of this metadata version. */
  readonly rules: RecordRules;
  readonly graphql: GraphqlPlan & { readonly schema: GraphQLSchema };
}

/** Everything the API and the worker need, wired once. Framework-free so it can be tested and reused. */
export interface Platform {
  readonly db: TenantDatabase;
  /** Delivers record and module events to their handlers (workflow triggers included). */
  readonly events: EventBus;
  readonly workflows: WorkflowEngine;
  /** Schedules and webhooks of workflows. */
  readonly triggers: WorkflowTriggers;
  /** Connectors (ADR 0038): connections to described services, their actions and triggers. */
  readonly connectors: ConnectorRuntime;
  /** The connector registry (ADR 0039): drafts, uploads, tests, review and OAuth apps. */
  readonly connectorRegistry: ConnectorRegistry;
  /** Connectors in the operator console (ADR 0039). */
  readonly consoleConnectors: ConsoleConnectors;
  readonly settings: WorkspaceSettingsStore;
  /** Exchange rates: lookups, workspace rates, and the shared rates the worker fetches. */
  readonly rates: ExchangeRates;
  /** Fetch published rates for every currency in use (the worker calls this daily). */
  refreshRates(): Promise<{ stored: number; failed: string[] }>;
  readonly access: AccessControl;
  /** The module marketplace's registry: publishers, uploads, review (ADR 0030). */
  readonly marketplace: ModuleRegistry;
  readonly identity: IdentityService;
  /** Staff accounts of the operator console (ADR 0031). Used by the console's API only. */
  readonly staff: StaffService;
  /** The operator console's services (ADR 0031). */
  readonly console: OperatorConsole;
  /** Customer accounts in the console: find, end sessions, reset two-factor, lock (ADR 0034). */
  readonly accounts: ConsoleAccounts;
  /** Switches, announcements and health in the console (ADR 0034). */
  readonly operations: PlatformOperations;
  /** Features staff can turn off for the platform or one workspace (ADR 0034). */
  readonly switches: PlatformSwitches;
  /** Notices for every signed-in customer (ADR 0034). */
  readonly announcements: Announcements;
  /** Workspace deletion with a waiting period, and full exports (ADR 0034). */
  readonly lifecycle: WorkspaceLifecycle;
  /** Sample records for demos (ADR 0045); the worker carries out what the commands request. */
  readonly sampleData: SampleData;
  /** Existing records worked out again after a calculation changed (ADR 0048). */
  readonly recalculations: Recalculations;
  /** Files and photos of records (ADR 0046); the worker calls `tick`. */
  readonly files: FileService;
  /** Records without permission checks: for exports the caller has already allowed. */
  readonly records: Pick<RecordRepository, 'titles'>;
  /**
   * Why the workspace is suspended, or null. Cached for ten seconds per workspace, so a suspension
   * reaches every process within that time (at once in the process that made it).
   */
  workspaceSuspended(tenantId: string): Promise<{ readonly at: string; readonly reason: string } | null>;
  /** Single sign-on, when the operator configured providers (ADR 0027). */
  readonly oidc: OidcSignOn | null;
  /** The platform's mail for account messages (password resets). */
  readonly mailer: Mailer;
  readonly bus: CommandBus;
  readonly registry: CommandRegistry;
  readonly ai: AiGateway;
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
  /** Signs approved marketplace versions (the operator console's API only). Processes that only install give the public key. */
  readonly registrySigningKey?: string;
  /** The registry's public key, for processes that install marketplace packages but never approve (the API and the worker). */
  readonly registryPublicKey?: string;
  /** OpenFGA to connect to, or a ready relationship store. */
  readonly openFga:
    { readonly apiUrl: string; readonly storeName: string; readonly apiToken?: string } | { readonly store: RelationshipStore };
  readonly clock?: Clock;
  readonly engine?: Engine;
  /** Where extension log lines go. */
  readonly extensionLog?: ExtensionDeps['log'];
  /** S3-compatible storage for files, or a ready store. Without it, files cannot be added. */
  readonly files?: S3Settings | { readonly store: ObjectStore };
  /** Seals secrets at rest (webhook and connection secrets, two-factor keys). Without it those are refused. */
  readonly secrets?: SecretBox;
  /** Sign-on providers and where they send people back (`<redirectBase>/<provider id>`). */
  readonly oidc?: {
    readonly providers: readonly OidcProvider[];
    readonly redirectBase: string;
    readonly fetch?: ConstructorParameters<typeof OidcSignOn>[4];
  };
  /** Where the customer web app is served, for links in account emails sent by staff. */
  readonly webUrl?: string;
  /** Account mail; without it messages are only logged. */
  readonly mailer?: Mailer;
  /** Development and tests only: let connections reach private addresses and plain http. */
  readonly allowPrivateNetworks?: boolean;
  /** Platform connectors: a folder of connector JSON files (ADR 0038). Default: none. */
  readonly connectorsDir?: string;
  /** The platform's own OAuth apps by connector key, from the environment (CONNECTOR_OAUTH_APPS). */
  readonly oauthApps?: Readonly<Record<string, OAuthApp>>;
  /** Tests and evals: answer every model call with this instead of the workspace's provider. */
  readonly aiModel?: DirectModel;
  /** Where published exchange rates come from; null turns fetching off. Default: Frankfurter. */
  readonly rateProvider?: RateProvider | null;
  /**
   * More commands, given the platform's services. The apps register the AI composer's commands
   * here, because platform and runtime code may not depend on the composer (ADR 0016).
   */
  readonly commands?: (services: PlatformServices) => readonly AnyCommand[];
}

/** Services commands outside the platform (the composer) build on. */
export interface PlatformServices {
  readonly pipeline: MetadataPipeline;
  readonly ai: AiGateway;
  /**
   * Check a change set and run scenarios on the metadata it would produce, in memory. Without a
   * valid candidate (the change set has errors) no scenario runs.
   */
  readonly scenarios: (
    tenantId: string,
    changeSet: unknown,
    scenarios: readonly ScenarioInput[],
  ) => Promise<{ report: unknown; results: ScenarioResult[] }>;
  /**
   * The assistant's commands (ADR 0037): those marked `ai: true`; reads run as a person; inputs
   * checked against a command's schema; and changes a person confirmed, run as them.
   */
  readonly commands: {
    catalog(): readonly {
      name: string;
      title: string;
      description: string;
      input: Record<string, unknown>;
      readOnly: boolean;
      destructive: boolean;
    }[];
    run(ctx: CommandContext, name: string, input: unknown): Promise<unknown>;
    check(name: string, input: unknown): string | undefined;
    /**
     * How a proposed change reads on its confirmation card: the command's title and mark, or what
     * its preview says for this input. Throws a DomainError when the input would not run.
     */
    preview(ctx: CommandContext, name: string, input: unknown): Promise<{ title: string; destructive: boolean }>;
    act(ctx: CommandContext, name: string, input: unknown): Promise<unknown>;
  };
  readonly newId: () => string;
  /** Each person's conversations with the assistant. */
  readonly assistantThreads: AssistantThreads;
  readonly now: () => Date;
  /** Modules on offer and what each adds, so the composer can propose installing them. */
  readonly modules: {
    available(): Promise<readonly ModuleManifest[]>;
    load(key: string, version: string): Promise<{ readonly manifest: ModuleManifest; readonly layer: readonly LayerEntry[] }>;
  };
}

export async function createPlatform(params: PlatformParams): Promise<Platform> {
  const clock = params.clock ?? systemClock;
  const db = TenantDatabase.fromUrls(params.ownerUrl, params.appUrl);
  await db.migrate(ALL_MIGRATIONS);
  const relationships = 'store' in params.openFga ? params.openFga.store : await OpenFgaStore.connect(params.openFga);
  const access = new AccessControl(db, relationships);
  const identity = new IdentityService(db, clock, access.identityHooks(), params.secrets);
  const engine = params.engine ?? (await createNodeEngine());
  const { marketplace, source, modules, moduleEvents } = await moduleSources({
    db,
    clock,
    engine,
    registryDir: params.registryDir,
    ...(params.registrySigningKey !== undefined ? { signingKey: params.registrySigningKey } : {}),
    ...(params.registryPublicKey !== undefined ? { publicKey: params.registryPublicKey } : {}),
  });
  const store = new PgMetadataStore(db, (q, v, objects) => requestRecalculation(q, v.tenantId, objects, v.actor, clock.now()));
  const settings = new WorkspaceSettingsStore(db);
  const staff = new StaffService(db, params.secrets, clock);
  const grants = new SupportGrants(db, staff, clock);
  const switches = new PlatformSwitches(db);
  const announcements = new Announcements(db);
  const mailer = params.mailer ?? logMailer(() => undefined);
  const suspension = suspensionCheck(db);
  const workspaceSuspended = suspension.suspended;
  const preferences = new UserPreferencesStore(db);
  const rates = new ExchangeRates(db);
  const rateProvider = params.rateProvider === undefined ? new FrankfurterProvider() : params.rateProvider;
  // A workspace may ask for fresh rates at most once a minute.
  const lastRefresh = new Map<string, number>();
  const connections = new Connections(db, params.secrets, {
    clock,
    ...(params.allowPrivateNetworks ? { allowPrivateNetworks: true } : {}),
  });
  // Connectors (ADR 0038, 0039): published ones from the registry (then the folder, for installs
  // without a console), OAuth apps set in the console (then the environment).
  const envApps = params.oauthApps ?? {};
  const network = params.allowPrivateNetworks ? { allowPrivateNetworks: true } : {};
  const redirectUri = `${(params.webUrl ?? 'http://localhost:5173').replace(/\/$/, '')}/oauth/callback`;
  const oauthApp = async (key: string): Promise<OAuthApp | undefined> => (await connectorRegistry.oauthApp(key)) ?? envApps[key];
  const connectorRegistry: ConnectorRegistry = new ConnectorRegistry({
    db,
    clock,
    engine: new ConnectorEngine({ clock, oauthApp, redirectUri, ...network }),
    ...(params.secrets ? { box: params.secrets } : {}),
    ...(params.registrySigningKey !== undefined ? { signingKey: params.registrySigningKey } : {}),
    ...(params.registryPublicKey !== undefined ? { publicKey: params.registryPublicKey } : {}),
  });
  const connectorStore = new ConnectorStore(
    db,
    combinedConnectors([
      connectorRegistry.published(),
      folderConnectors(params.connectorsDir ? loadConnectorDir(params.connectorsDir) : []),
    ]),
    async (key) => (await oauthApp(key)) !== undefined,
    clock,
  );
  const connectors = new ConnectorRuntime(db, connections, connectorStore, { clock, oauthApp, redirectUri, ...network });
  const followers: { triggers?: WorkflowTriggers } = {};
  const pipeline = new ChangePipeline({
    store,
    modules,
    engine,
    clock,
    storage: metadataStorage(db),
    // Workflow schedules and webhooks follow every metadata change (the worker heals misses).
    onApplied: async (tenantId, version, actor) => {
      await followers.triggers?.sync(tenantId, version, actor);
    },
  });
  const repo = new RecordRepository(db, clock);
  const capacity = new CapacityBook(db, clock);
  const files = new FileService(db, params.files && ('store' in params.files ? params.files.store : new S3Store(params.files)), clock);

  const documents = new DocumentService({
    records: repo,
    models: async (tenantId) => (await workspace(tenantId)).models,
    settings: (tenantId) => settings.get(tenantId),
    logo: (tenantId) => settings.logo(tenantId),
    draw: drawPdf,
  });
  const documentLayout = async (tenantId: string, id: string): Promise<DocumentProps> => {
    const c = (await workspace(tenantId)).components.get(id);
    if (c?.type !== 'document') throw new DomainError('NOT_FOUND', `This workspace has no document "${id}"`);
    return documentPropsSchema.parse(c.props);
  };

  const cache = new Map<string, WorkspaceView>();
  async function workspace(tenantId: string): Promise<WorkspaceView> {
    const hit = cache.get(tenantId);
    if (hit && hit.version === (await store.version(tenantId))) return hit;
    const meta = await store.load(tenantId);
    const planned = await modules.plan(meta.requested);
    const available = await source.available();
    const manifests = planned.flatMap((pm) => available.filter((m) => m.key === pm.key && m.version === pm.version));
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
      components,
      models,
      modules: new Map(planned.map((m) => [m.key, m.version])),
      extensions: extensionsOf(manifests),
      rules: new RecordRules(components, engine, clock),
      graphql: { ...plan, schema: buildSchema(plan.sdl) },
    };
    cache.set(tenantId, view);
    return view;
  }

  // Extensions: sandboxed plugins of installed modules, with host functions scoped to each call.
  const late: { bus?: CommandBus; registry?: CommandRegistry } = {};
  const execute = (ctx: Parameters<CommandBus['execute']>[0], command: string, input: unknown): Promise<unknown> => {
    if (!late.bus) throw new Error('command bus not ready');
    return late.bus.execute(ctx, command, input);
  };
  const extensionDeps: ExtensionDeps = {
    host: new PluginHost(ExtensionRunner.services(() => extensionDeps)),
    source,
    workspace,
    execute,
    access: (tenantId, actor) => access.for(tenantId, actor),
    engine,
    clock,
    ...(params.extensionLog ? { log: params.extensionLog } : {}),
    http: (tenantId, connection, call) => {
      if (db.holdsEvents(tenantId)) throw new DomainError('CONFLICT', 'Outside services are not called while sample data loads');
      return connections.http(tenantId, connection, httpCall(call));
    },
  };
  const extensions = new ExtensionRunner(extensionDeps);

  // The workspace's flows and validation models, for the record commands.
  const rulesOf = async (tenantId: string): Promise<RecordRules> => (await workspace(tenantId)).rules;
  // Linked records the object's rules read, as the caller sees them: a record the caller may not
  // read is empty to the rule, so rules never reveal more than the person could open.
  // Aggregates count across the whole workspace, whatever the caller may read: a rule such as "no
  // double booking" must see every booking to hold. Only the rule's own message reaches the caller
  // (ADR 0016).
  // The rate a model input asks for: from the currency of the first amount given to the base
  // currency, on the day of its date field (one relation away allowed), else today.
  const rateInput = async (
    ctx: CommandContext,
    m: ObjectModel,
    r: { amount: readonly string[]; date?: string },
    values: Readonly<Record<string, unknown>>,
    base: string,
    timeZone: string,
  ): Promise<string | null> => {
    const money = r.amount.map((k) => values[k]).find((v) => typeof v === 'object' && v !== null && 'currency' in v) as
      { currency: string } | undefined;
    if (!money) return null;
    if (money.currency === base) return '1';
    let dated: unknown;
    if (r.date !== undefined) {
      const [first = '', sub] = r.date.split('.');
      if (sub === undefined) dated = values[first];
      else {
        const target = m.fields.find((f) => f.key === first)?.target;
        const tm = target !== undefined ? (await workspace(ctx.tenantId)).models.get(target) : undefined;
        const id = values[first];
        const rec = tm && typeof id === 'string' ? await repo.get({ tenantId: ctx.tenantId, actor: ctx.actor }, tm, id) : null;
        dated = rec?.values[sub];
      }
    }
    const day =
      typeof dated === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dated)
        ? dated
        : (dayIn(dated ?? clock.now().toISOString(), timeZone) ?? clock.now().toISOString().slice(0, 10));
    return rates.rate(ctx.tenantId, money.currency, base, day);
  };
  const linkedFor = async (
    ctx: CommandContext,
    m: ObjectModel,
    values: Readonly<Record<string, unknown>>,
    id?: string,
    // Inside a write's transaction, aggregates are read on its connection (ADR 0021).
    tx?: TxReader,
    /** Rules that are not saved yet, to try them. */
    draft?: RecordRules,
  ): Promise<LinkedRecords> => {
    const view = await workspace(ctx.tenantId);
    const rules = draft ?? view.rules;
    const out: Record<string, unknown> = {};
    const wanted = rules.settingsFor(m.object.key);
    const rateInputs = rules.ratesFor(m.object.key);
    if (wanted.length > 0 || rateInputs.length > 0) {
      const ws = await settings.get(ctx.tenantId);
      const read = settingReader(view.components, ws);
      for (const st of wanted) out[st.name] = read(st.setting);
      for (const r of rateInputs) out[r.name] = await rateInput(ctx, m, r, values, ws.locale.baseCurrency, ws.timeZone);
    }
    const days = rules.daysFor(m.object.key);
    if (days.length > 0) {
      // A date-time's calendar day, as the workspace sees it.
      const timeZone = (await settings.get(ctx.tenantId)).timeZone;
      for (const d of days) out[d.name] = dayIn(values[d.field], timeZone);
    }
    for (const { name, spec } of rules.aggregatesFor(m.object.key)) {
      const tm = view.models.get(spec.object);
      if (!tm) {
        out[name] = null;
        continue;
      }
      const filter = spec.where.map((w) => ({
        field: w.field,
        op: w.op,
        value: w.value !== undefined ? w.value : w.this === 'id' ? (id ?? null) : (values[w.this ?? ''] ?? null),
      }));
      if (filter.some((w) => w.field.includes('.'))) {
        // A filter one relation away ("payment.status"): the grouped query joins the related records.
        const via = (path: string) => {
          const [first = '', second] = path.split('.');
          if (second === undefined) return { field: first };
          const target = tm.fields.find((x) => x.key === first)?.target;
          const rm = target !== undefined ? view.models.get(target) : undefined;
          if (!rm) throw new DomainError('VALIDATION_FAILED', `${tm.object.key} has no relation "${first}"`);
          return { field: second, via: { relation: first, model: rm } };
        };
        const q = {
          groupBy: [],
          sums: spec.measure === 'sum' && spec.field !== undefined ? [{ name: 'v', field: spec.field }] : [],
          filter: filter.map((w) => ({ ...via(w.field), op: w.op, value: w.value })),
          ...(id !== undefined ? { exclude: id } : {}),
        };
        const [row] = tx ? await tx.groups(tm, q) : await repo.groups({ tenantId: ctx.tenantId, actor: ctx.actor }, tm, q);
        if (spec.measure === 'count') out[name] = row?.count ?? 0;
        else {
          const v = row?.sums['v'] ?? null;
          const cur = row?.currencies['v'] ?? null;
          out[name] = v === null ? null : cur !== null ? { amount: v, currency: cur } : v;
        }
        continue;
      }
      const query = {
        measure: spec.measure,
        ...(spec.field !== undefined ? { field: spec.field } : {}),
        filter,
        ...(id !== undefined ? { exclude: id } : {}),
      };
      out[name] = tx ? await tx.aggregate(tm, query) : await repo.aggregate({ tenantId: ctx.tenantId, actor: ctx.actor }, tm, query);
    }
    for (const k of rules.linkedFields(m.object.key)) {
      const target = m.fields.find((f) => f.key === k)?.target;
      const tm = target !== undefined ? view.models.get(target) : undefined;
      const id = values[k];
      out[k] = null;
      if (!tm || typeof id !== 'string') continue;
      const r = await repo.get({ tenantId: ctx.tenantId, actor: ctx.actor }, tm, id);
      if (!r) continue;
      try {
        await ctx.access.assertRecord(tm.object.key, r, 'read');
        out[k] = { ...r.values, id: r.id };
      } catch {
        // Not readable by this person: empty to the rule.
      }
    }
    // Two links deep ("Loan.Member"): the second record is loaded the same way, with the caller's access.
    for (const { link, sub } of rules.deepLinks(m.object.key)) {
      const first = out[link] as Record<string, unknown> | null | undefined;
      if (!first) continue;
      const linkTargetKey = m.fields.find((f) => f.key === link)?.target;
      const target = linkTargetKey !== undefined ? view.models.get(linkTargetKey)?.fields.find((f) => f.key === sub)?.target : undefined;
      const tm = target !== undefined ? view.models.get(target) : undefined;
      const id = first[sub];
      let second: Record<string, unknown> | null = null;
      if (tm && typeof id === 'string') {
        const r = await repo.get({ tenantId: ctx.tenantId, actor: ctx.actor }, tm, id);
        if (r) {
          try {
            await ctx.access.assertRecord(tm.object.key, r, 'read');
            second = { ...r.values, id: r.id };
          } catch {
            // Not readable by this person: empty to the rule.
          }
        }
      }
      out[link] = { ...first, [sub]: second };
    }
    return out;
  };
  // The counters a write needs: the pattern rendered with the record's values and its day.
  const numbersFor = async (
    ctx: CommandContext,
    m: ObjectModel,
    due: readonly FieldProps[],
    values: Readonly<Record<string, unknown>>,
  ): Promise<NonNullable<WriteGuards['sequences']>[number][]> => {
    const ws = await settings.get(ctx.tenantId);
    const timeZone = ws.timeZone;
    const read = settingReader((await workspace(ctx.tenantId)).components, ws);
    return due.flatMap((field) => {
      // A pattern set in the module's settings replaces the field's own (ADR 0025).
      const chosen = field.sequence?.patternSetting !== undefined ? read(field.sequence.patternSetting) : null;
      const f = typeof chosen === 'string' && field.sequence ? { ...field, sequence: { ...field.sequence, pattern: chosen } } : field;
      if (!f.sequence) return [];
      const dated = f.sequence.date !== undefined ? values[f.sequence.date] : undefined;
      const day =
        typeof dated === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dated)
          ? dated
          : (dayIn(dated ?? clock.now().toISOString(), timeZone) ?? clock.now().toISOString().slice(0, 10));
      const { prefix, render } = sequenceFormat(f.sequence, values, day);
      return [{ field: f.key, counter: `field:${m.object.key}.${f.key}`, prefix, render }];
    });
  };
  /**
   * Companion values of money fields marked `convert` (ADR 0026): the rate to the base currency and
   * the amount in it. The rate is looked up when it is empty, or when the currency or the date
   * changed; a rate the person typed in this write stays; a locked record keeps its rate.
   */
  const conversions = async (
    ctx: CommandContext,
    m: ObjectModel,
    values: Readonly<Record<string, unknown>>,
    opts: { before?: Readonly<Record<string, unknown>>; typed?: ReadonlySet<string>; createdAt?: string; locked?: boolean } = {},
  ): Promise<Record<string, unknown>> => {
    const fields = m.fields.filter((f) => f.type === 'money' && f.convert !== undefined);
    if (fields.length === 0) return {};
    const ws = await settings.get(ctx.tenantId);
    const base = ws.locale.baseCurrency;
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      const rk = `${f.key}Rate`;
      const bk = `${f.key}Base`;
      if (opts.typed?.has(bk) === true)
        throw new DomainError('VALIDATION_FAILED', `${f.label} in base currency is calculated from the amount and its rate`, { field: bk });
      const amount = values[f.key] as { amount: string; currency: string } | null | undefined;
      if (amount === null || amount === undefined || typeof amount !== 'object') {
        if (values[rk] != null) out[rk] = null;
        if (values[bk] != null) out[bk] = null;
        continue;
      }
      const dateKey = f.convert?.date;
      const dated = dateKey !== undefined ? values[dateKey] : (opts.createdAt ?? clock.now().toISOString());
      const day =
        typeof dated === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dated)
          ? dated
          : (dayIn(dated ?? clock.now().toISOString(), ws.timeZone) ?? clock.now().toISOString().slice(0, 10));
      const prev = opts.before?.[f.key] as { currency?: string } | null | undefined;
      const current = values[rk];
      const typed = opts.typed?.has(rk) === true && typeof current === 'string' && current !== '';
      const moved =
        !opts.before ||
        prev?.currency !== amount.currency ||
        (dateKey !== undefined && JSON.stringify(opts.before[dateKey]) !== JSON.stringify(values[dateKey]));
      let rate: string | null = typeof current === 'string' && current !== '' ? current : null;
      if (amount.currency === base) rate = '1';
      else if (!typed && (rate === null || (moved && !opts.locked))) {
        rate = await rates.rate(ctx.tenantId, amount.currency, base, day);
        if (rate === null)
          throw new DomainError(
            'VALIDATION_FAILED',
            `No ${amount.currency} → ${base} rate on or before ${day}. Add one in Settings > Currencies, or type the rate for ${f.label}.`,
            { field: rk },
          );
      }
      if (rate === null) continue;
      const baseAmount = { amount: multiplyRound(amount.amount, rate, currencyExponent(base)), currency: base };
      if (!sameValue(values[rk], rate) || typeof values[rk] !== 'string') out[rk] = rate;
      if (!sameValue(values[bk], baseAmount)) out[bk] = baseAmount;
    }
    return out;
  };
  /**
   * Work a record's calculated fields out now, also when it is locked, and save what changed: the record
   * as saved, or nothing when all was right. `keep`: a locked record only gains values it did not have.
   */
  const workOut = async (ctx: CommandContext, m: ObjectModel, r: RecordJson, keep = false): Promise<RecordJson | undefined> => {
    const view = await workspace(ctx.tenantId);
    const calculated = view.rules.calculatedFields(m.object.key, m.fields);
    if (calculated.length === 0) return undefined;
    const locked = view.rules.lockedState(m.object.key, r.values) !== undefined;
    const next = view.rules.calculate(m.object.key, m.fields, r.values, await linkedFor(ctx, m, r.values, r.id));
    const changes: Record<string, unknown> = {};
    for (const k of calculated) {
      const fixed = keep && locked && (r.values[k] ?? null) !== null;
      if (!fixed && !sameValue(next[k], r.values[k])) changes[k] = next[k];
    }
    if (!(keep && locked))
      Object.assign(changes, await conversions(ctx, m, { ...r.values, ...changes }, { before: r.values, createdAt: r.createdAt, locked }));
    if (Object.keys(changes).length === 0) return undefined;
    return repo.update({ tenantId: ctx.tenantId, actor: ctx.actor }, m, r.id, r.version, changes);
  };
  /**
   * Records changed: work out the records that sum them or that they are part of, and then what sums those
   * (ADR 0048). Each is worked out once per round, on what is saved by then. Lines come before documents
   * and documents before customers, always, so two saves wait for each other instead of getting stuck. The
   * change pipeline refuses circles, so it ends.
   */
  const afterChange: NonNullable<RecordRulesPort['afterChange']> = async (ctx, changed, held) => {
    const { rules, models } = await workspace(ctx.tenantId);
    const waiting = new Map<string, Set<string>>();
    const follow = (m: ObjectModel, versions: typeof held): void => {
      for (const { via, target } of rules.summedBy(m.object.key, m.fields))
        for (const values of versions) {
          const id = values?.[via];
          if (typeof id === 'string') waiting.set(target, (waiting.get(target) ?? new Set()).add(id));
        }
    };
    follow(changed, held);
    while (waiting.size > 0) {
      const [object = ''] = [...waiting.keys()].sort(
        (a, b) => levelsAbove(b, rules, models) - levelsAbove(a, rules, models) || (a < b ? -1 : 1),
      );
      const ids = [...(waiting.get(object) ?? [])].sort();
      waiting.delete(object);
      const m = models.get(object);
      if (!m) continue;
      for (const id of ids) {
        const r = await repo.hold({ tenantId: ctx.tenantId, actor: ctx.actor }, m, id);
        const saved = r && (await workOut(ctx, m, r));
        if (saved) follow(m, [saved.values, r.values]);
      }
    }
  };
  const together: NonNullable<RecordRulesPort['together']> = async (ctx, save) => {
    for (let attempt = 1; ; attempt += 1) {
      const part = db.joins(ctx.tenantId);
      try {
        return await db.joined(ctx.tenantId, { holdEvents: false }, save);
      } catch (e) {
        // Two saves held what the other needed, and the database undid this one: run it again.
        if (part || attempt === SAVE_ATTEMPTS || !isDeadlock(e)) throw e;
      }
    }
  };
  /** The workspace's components as they would be with this calculated field. */
  const withCalculation = async (
    tenantId: string,
    id: string,
    model: ModelProps,
    field: FieldProps,
  ): Promise<ReadonlyMap<string, ResolvedComponent>> => {
    const fieldId = `field:${field.object}.${field.key}`;
    return new Map([
      ...(await workspace(tenantId)).components,
      [id, drafted(id, 'model', model)],
      [fieldId, drafted(fieldId, 'field', field)],
    ]);
  };
  const recalculations = new Recalculations({
    db,
    clock,
    records: repo,
    models: async (tenantId) => (await workspace(tenantId)).models,
    access: (tenantId, actor) => access.for(tenantId, actor),
    recalculate: async (ctx, m, r) => (await workOut(ctx, m, r, true)) !== undefined,
    summing: async (tenantId, object) => {
      const { rules, models } = await workspace(tenantId);
      const targets = rules.summedBy(object, models.get(object)?.fields ?? []).map((s) => s.target);
      return [...new Set(targets)].filter((t) => rules.calculatedFields(t, models.get(t)?.fields ?? []).length > 0);
    },
  });
  const filled = async (
    ctx: CommandContext,
    m: ObjectModel,
    values: Readonly<Record<string, unknown>>,
    typed: Readonly<Record<string, unknown>>,
    before?: Readonly<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> =>
    filledFromLinks({ repo, models: (await workspace(ctx.tenantId)).models }, ctx, m, values, typed, before);
  const rulesPort: RecordRulesPort = {
    // Order on save: extensions prepare values, flows and validation models check, extensions validate.
    prepareCreate: async (ctx, m, values) => {
      const given = await extensions.prepare(ctx, m.object.key, 'create', values);
      const prepared = { ...given, ...(await filled(ctx, m, given, given)) };
      const ruled = (await rulesOf(ctx.tenantId)).prepareCreate(m.object.key, m.fields, prepared, await linkedFor(ctx, m, prepared));
      const out = { ...ruled, ...(await conversions(ctx, m, ruled, { typed: new Set(Object.keys(values)) })) };
      await extensions.validate(ctx, m.object.key, 'create', out);
      return out;
    },
    checkUpdate: async (ctx, m, current, changes) => {
      const given = await extensions.prepare(ctx, m.object.key, 'update', { ...current.values, ...changes }, current.values);
      const merged = { ...given, ...(await filled(ctx, m, given, changes, current.values)) };
      const next: Record<string, unknown> = { ...changes };
      for (const [k, v] of Object.entries(merged)) if (JSON.stringify(v) !== JSON.stringify(current.values[k])) next[k] = v;
      const saved = (await rulesOf(ctx.tenantId)).checkUpdate(
        m.object.key,
        m.fields,
        current.values,
        next,
        await linkedFor(ctx, m, { ...current.values, ...next }, current.id),
      );
      const converted = {
        ...saved,
        ...(await conversions(
          ctx,
          m,
          { ...current.values, ...saved },
          { before: current.values, typed: new Set(Object.keys(changes)), createdAt: current.createdAt },
        )),
      };
      await extensions.validate(ctx, m.object.key, 'update', { ...current.values, ...converted }, current.values);
      return converted;
    },
    afterMove: async (ctx, m, r, field) =>
      (await rulesOf(ctx.tenantId)).calculatesWith(m.object.key, field) ? ((await workOut(ctx, m, r)) ?? r) : r,
    afterChange,
    withinCapacity: async (ctx, m, saved) =>
      refuseShortages(
        {
          book: capacity,
          models: (await workspace(ctx.tenantId)).models,
          timeZone: async () => (await settings.get(ctx.tenantId)).timeZone,
        },
        ctx,
        m,
        saved,
      ),
    together,
    // ADR 0021: locked records and their lines, numbers from sequences.
    guards: async (ctx, m, kind, values, before) => {
      const view = await workspace(ctx.tenantId);
      if (kind === 'delete' && before) {
        const locked = view.rules.lockedState(m.object.key, before);
        if (locked)
          throw new DomainError('CONFLICT', `This ${m.object.labelSingular.toLowerCase()} is ${locked.label}, so it cannot be deleted`, {
            state: locked.state,
          });
      }
      const parents: NonNullable<WriteGuards['parents']>[number][] = [];
      // Changing only fields that stay editable when locked (a ledger line cleared by the bank)
      // leaves the parent's lock alone; anything else of a locked parent's line is refused.
      const changed = kind === 'update' && values && before ? Object.keys(values).filter((k) => !sameValue(values[k], before[k])) : [];
      const exempt =
        kind === 'update' && changed.length > 0 && changed.every((k) => m.fields.find((x) => x.key === k)?.editableWhenLocked === true);
      for (const pl of exempt ? [] : view.rules.parentLocks(m.fields)) {
        const pm = view.models.get(pl.target);
        if (!pm) continue;
        const ids = new Set([values?.[pl.relation], before?.[pl.relation]].filter((x): x is string => typeof x === 'string'));
        for (const id of ids)
          parents.push({
            model: pm,
            id,
            field: pl.field,
            blocked: pl.blocked,
            message: `This ${m.object.labelSingular.toLowerCase()} is part of a ${pm.object.labelSingular.toLowerCase()} that is ${pl.labels.join(' or ')}, so it cannot be changed`,
          });
      }
      const due = kind === 'create' && values ? view.rules.sequencesDue(m.fields, values, 'create') : [];
      const sequences = due.length > 0 && values ? await numbersFor(ctx, m, due, values) : [];
      return parents.length + sequences.length > 0 ? { parents, sequences } : undefined;
    },
    // Recompute a record's calculated fields now, also when it is locked: only derived values change.
    recalculate: async (ctx, m, r) => (await workOut(ctx, m, r)) ?? r,
    lockOf: async (ctx, m, r) => {
      const view = await workspace(ctx.tenantId);
      const own = view.rules.lockedState(m.object.key, r.values);
      if (own)
        return {
          reason: `This ${m.object.labelSingular.toLowerCase()} is ${own.label}`,
          editable: m.fields.filter((f) => f.editableWhenLocked === true).map((f) => f.key),
        };
      for (const pl of view.rules.parentLocks(m.fields)) {
        const pm = view.models.get(pl.target);
        const id = r.values[pl.relation];
        if (!pm || typeof id !== 'string') continue;
        const parent = await repo.get({ tenantId: ctx.tenantId, actor: ctx.actor }, pm, id);
        const locked = parent ? view.rules.lockedState(pm.object.key, parent.values) : undefined;
        if (locked) return { reason: `Its ${pm.object.labelSingular.toLowerCase()} is ${locked.label}`, editable: [] };
      }
      return undefined;
    },
    transitionGuards: async (ctx, m, r, move) => {
      const view = await workspace(ctx.tenantId);
      const due = view.rules.sequencesDue(m.fields, r.values, { to: move.to });
      return {
        verify: async (tx) => {
          view.rules.recheck(m.object.key, m.fields, r.values, move, await linkedFor(ctx, m, r.values, r.id, tx));
        },
        sequences: due.length > 0 ? await numbersFor(ctx, m, due, r.values) : [],
      };
    },
    options: async (ctx, m, r) =>
      (await rulesOf(ctx.tenantId)).options(
        m.object.key,
        m.fields,
        r.values,
        (roles) => ctx.access.holdsAnyRole(roles),
        await linkedFor(ctx, m, r.values, r.id),
      ),
    transition: async (ctx, m, r, event, field) =>
      (await rulesOf(ctx.tenantId)).transition(
        m.object.key,
        m.fields,
        r.values,
        event,
        (roles) => ctx.access.holdsAnyRole(roles),
        field,
        await linkedFor(ctx, m, r.values, r.id),
      ),
  };

  const code = await CodeRunner.create();
  // Workflows run commands through the same bus as everyone else, as the person who caused them.
  const notifications = new NotificationStore(db);
  const notifier = new Notifier({
    store: notifications,
    members: (tenantId) => identity.members(tenantId),
    emailWanted: async (userId) => (await preferences.get(userId)).notifyByEmail,
    workspaceName: async (tenantId) => (await settings.get(tenantId)).name,
    mail: (to, subject, text) => mailer.send({ to, subject, text }),
    webUrl: params.webUrl ?? 'http://localhost:5173',
    now: () => clock.now(),
  });
  const workflows = new WorkflowEngine({
    db,
    execute,
    code,
    extension: (ctx, ref, input) => extensions.step(ctx, ref, input),
    http: (tenantId, connection, call) => connections.http(tenantId, connection, call),
    email: (tenantId, connection, msg) => connections.email(tenantId, connection, msg),
    document: async (tenantId, actor, document, recordId) =>
      documents.make({ tenantId, actor }, access.for(tenantId, actor), await documentLayout(tenantId, document), recordId),
    connector: (tenantId, connection, action, input, idempotencyKey, pin) =>
      connectors.run(tenantId, connection, action, input, { idempotencyKey, ...(pin ? { pin } : {}) }),
    write: (tenantId, actor, request) => writeText(tenantId, actor, request),
    access: (tenantId, actor) => access.for(tenantId, actor),
    components: async (tenantId) => (await workspace(tenantId)).components,
    engine,
    clock,
    moduleEvents,
    taskEvents: {
      assigned: (tenantId, task) => notifier.assigned(tenantId, task),
      decided: (tenantId, task) => notifier.decided(tenantId, task),
    },
  });
  const workflowDrafts = new WorkflowDrafts({ db, clock });
  const triggers = new WorkflowTriggers({
    db,
    engine: workflows,
    components: async (tenantId) => (await workspace(tenantId)).components,
    timeZone: async (tenantId) => (await settings.get(tenantId)).timeZone,
    ...(params.secrets ? { secrets: params.secrets } : {}),
    clock,
    connectors: {
      pollInterval: (tenantId, connection, trigger, pin) => connectors.pollInterval(tenantId, connection, trigger, pin),
      poll: (tenantId, connection, trigger, settings, state, pin) => connectors.poll(tenantId, connection, trigger, settings, state, pin),
      webhook: (tenantId, connection, trigger, req, pin) => connectors.webhook(tenantId, connection, trigger, req, pin),
    },
  });
  followers.triggers = triggers;
  const events = new EventBus(db, new EventRegistry().register(...PLATFORM_EVENTS, ...moduleEvents.map(moduleEventContract)), clock);
  for (const h of [...workflows.triggerHandlers(), ...workflows.moduleEventHandlers()]) events.subscribe(h);

  const aiStore = new AiStore(db, clock);
  const ai = new AiGateway({
    store: aiStore,
    http: (tenantId, connection, call) => connections.http(tenantId, connection, call),
    ...(params.aiModel ? { direct: params.aiModel } : {}),
  });
  /** An AI step's text (ADR 0038): the workspace's model, as the run's person, counted like any AI call. */
  async function writeText(
    tenantId: string,
    actor: Actor,
    request: { instructions: string; input: unknown; maxWords: number },
  ): Promise<string> {
    const answer = await ai.generate(tenantId, actor, {
      purpose: 'workflow.aiAgent',
      system:
        'You write short texts for business workflows, such as summaries and messages. Follow the instructions, use only the data given, never invent figures, and answer in plain text without markdown headings. ' +
        `Keep it under about ${String(request.maxWords)} words.`,
      messages: [
        {
          role: 'user',
          content: `Instructions:\n${request.instructions}\n\nData:\n${JSON.stringify(request.input ?? null).slice(0, 60_000)}`,
        },
      ],
      schema: z.object({ text: z.string().max(20_000) }),
      schemaName: 'workflow_text',
      maxTokens: Math.min(4000, request.maxWords * 3 + 200),
    });
    return answer.value.text;
  }
  /** Commands marked for the assistant (`ai: true`), with their input schemas (built once, on first use). */
  let catalog: ReturnType<PlatformServices['commands']['catalog']> | undefined;
  const services: PlatformServices = {
    pipeline,
    ai,
    commands: {
      catalog: () => {
        if (!late.registry) return [];
        if (!catalog) {
          const offered = late.registry.list().filter((c) => c.surfaces.ai);
          const tools = mcpTools(late.registry);
          catalog = offered.flatMap((c, i) =>
            c.ai
              ? [
                  {
                    name: c.name,
                    title: c.title,
                    description: c.description,
                    input: tools[i]?.inputSchema ?? {},
                    readOnly: c.readOnly,
                    destructive: c.destructive === true,
                  },
                ]
              : [],
          );
        }
        return catalog;
      },
      // Reads only, whoever asks: nothing that changes data runs through here.
      run: async (ctx, name, input) => {
        if (late.registry?.get(name)?.readOnly !== true) throw new DomainError('FORBIDDEN', `${name} is not a read-only command`);
        return execute(ctx, name, input);
      },
      check: (name, input) => {
        const c = late.registry?.get(name);
        if (!c) return `there is no command ${name}`;
        const r = c.input.safeParse(input);
        return r.success
          ? undefined
          : r.error.issues
              .slice(0, 5)
              .map((x) => `${x.path.join('.') || '(input)'}: ${x.message}`)
              .join('; ');
      },
      preview: async (ctx, name, input) => {
        const c = late.registry?.get(name);
        if (!c) throw new DomainError('NOT_FOUND', `There is no command ${name}`);
        const own = c.preview ? await c.preview(ctx, c.input.parse(input) as never) : {};
        return { title: own.title ?? c.title, destructive: own.destructive === true || c.destructive === true };
      },
      // A change the person confirmed: only commands marked for the assistant, run as that person.
      act: async (ctx, name, input) => {
        const c = late.registry?.get(name);
        if (!c?.ai || c.readOnly) throw new DomainError('FORBIDDEN', `The assistant may not run ${name}`);
        return execute(ctx, name, input);
      },
    },
    newId: () => uuidv7(),
    assistantThreads: new AssistantThreads(db),
    now: () => clock.now(),
    modules: {
      available: () => source.available(),
      load: async (key, version) => {
        const pkg = await source.load(key, version);
        return validateModule({ manifest: pkg.manifest, layer: pkg.layer, hasServer: false });
      },
    },
    scenarios: async (tenantId, changeSet, scenarios) => {
      const preview = await pipeline.preview(tenantId, changeSet);
      if (!preview.components || !(preview.report as { ok: boolean }).ok) return { report: preview.report, results: [] };
      const ws = await settings.get(tenantId);
      const known = await rates.snapshot(tenantId);
      const runner = new ScenarioRunner(preview.components, engine, clock, ws.timeZone, {
        setting: settingReader(preview.components, ws),
        baseCurrency: ws.locale.baseCurrency,
        rate: (from, to, day) => known(from, to, day),
      });
      return { report: preview.report, results: await runner.run(scenarios.map((x) => scenarioSchema.parse(x))) };
    },
  };

  // The base currency is fixed once a converted amount exists: changing it would mean revaluing.
  const baseCurrencyLock = async (ctx: CommandContext, from: string): Promise<string | undefined> => {
    for (const m of (await workspace(ctx.tenantId)).models.values())
      for (const f of m.fields)
        if (
          f.type === 'money' &&
          f.convert !== undefined &&
          (await repo.anyValue({ tenantId: ctx.tenantId, actor: ctx.actor }, m, `${f.key}Base`))
        )
          return `${m.object.labelSingular} records already hold amounts converted to ${from}, so the base currency stays ${from}`;
    return undefined;
  };
  const reportDeps: ReportDeps = {
    repo,
    models: async (tenantId) => (await workspace(tenantId)).models,
    reports: async (tenantId) => {
      const out = new Map<string, ReportProps>();
      for (const c of (await workspace(tenantId)).components.values()) {
        if (c.type !== 'report') continue;
        const r = reportPropsSchema.safeParse(c.props);
        if (r.success) out.set(c.id, r.data);
      }
      return out;
    },
    timeZone: async (tenantId) => (await settings.get(tenantId)).timeZone,
    baseCurrency: async (tenantId) => (await settings.get(tenantId)).locale.baseCurrency,
    evaluate: (formulas, types, values) => {
      const model = {
        elements: [
          ...Object.entries(types).map(([name, type]) => ({ kind: 'input', name, type })),
          ...formulas.map((f) => ({ kind: 'value', name: f.id, formula: f.formula })),
        ],
      };
      return engine.evaluate(model as unknown as ModelDefinition, values as Record<string, ValueJson>, {
        asOf: clock.now().toISOString().slice(0, 10),
      }).outputs;
    },
  };
  const setupStore = new WorkspaceSetupStore(db);
  const lifecycle = new WorkspaceLifecycle({
    db,
    clock,
    mailer,
    identity,
    staff,
    execute,
    models: async (tenantId) => (await workspace(tenantId)).models,
    metadata: (tenantId) => store.load(tenantId),
  });
  const sampleData = new SampleData({
    db,
    clock,
    records: repo,
    workspace,
    timeZone: async (tenantId) => (await settings.get(tenantId)).timeZone,
    access: (tenantId, actor) => access.for(tenantId, actor),
    execute,
    files,
    moduleFile: (key, version, path) => source.readFile(key, version, path),
  });
  const registry = new CommandRegistry().register(
    ...recordCommands({ repo, models: async (tenantId) => (await workspace(tenantId)).models, rules: rulesPort, files }),
    ...capacityCommands({
      book: capacity,
      repo,
      models: async (tenantId) => (await workspace(tenantId)).models,
      timeZone: async (tenantId) => (await settings.get(tenantId)).timeZone,
    }),
    ...calculationCommands({
      repo,
      models: async (tenantId) => (await workspace(tenantId)).models,
      calculations: {
        check: (model, output) => {
          const checked = engine.check(definitionOf(model));
          return {
            type: checked.types?.[output],
            // Without a formula the engine can read, its complaint about the missing output says nothing more.
            problems: checked.diagnostics.filter((d) => d.element !== undefined).map((d) => ({ message: d.message, span: d.span })),
          };
        },
        circles: async (tenantId, id, model, field) =>
          circleIssues(await withCalculation(tenantId, id, model, field)).map((i) => i.message),
        example: async (ctx, m, record, model, field) => {
          const id = 'model:draft';
          const rules = new RecordRules(new Map([[id, drafted(id, 'model', model)]]), engine, clock);
          const fields = [...m.fields.filter((f) => f.key !== field.key), field];
          try {
            return rules.tryOut(id, fields, record.values, await linkedFor(ctx, m, record.values, record.id, undefined, rules));
          } catch (e) {
            if (e instanceof EngineError || e instanceof DomainError) return { problem: e.message };
            throw e;
          }
        },
        status: (tenantId) => recalculations.status(tenantId),
      },
    }),
    ...documentCommands({
      documents,
      layout: documentLayout,
      setup: async (tenantId) => documentSetup((await workspace(tenantId)).components),
    }),
    ...fileCommands({ files, repo, models: async (tenantId) => (await workspace(tenantId)).models }),
    ...metadataCommands({ pipeline }),
    ...moduleCommands({
      catalog: {
        available: () => source.available(),
        listings: () => marketplace.listings(),
        load: (key, version) => services.modules.load(key, version),
      },
    }),
    ...notificationCommands({
      notifications: {
        list: (tenantId, userId) => notifications.list(tenantId, userId),
        markRead: (tenantId, userId, ids) => notifications.markRead(tenantId, userId, ids, clock.now()),
      },
    }),
    ...setupCommands({
      setup: {
        state: (tenantId) => setupStore.state(tenantId),
        confirm: (tenantId, step) => setupStore.confirm(tenantId, step, clock.now()),
        dismiss: (tenantId, hidden) => setupStore.dismiss(tenantId, hidden, clock.now()),
        facts: async (ctx) => {
          const [logo, s, meta, team] = await Promise.all([
            settings.logo(ctx.tenantId),
            settings.get(ctx.tenantId),
            store.load(ctx.tenantId),
            setupStore.hasTeam(ctx.tenantId, clock.now()),
          ]);
          const ws = await workspace(ctx.tenantId);
          return {
            logo: logo !== null,
            country: s.locale.country !== undefined,
            converted: (await baseCurrencyLock(ctx, s.locale.baseCurrency)) !== undefined,
            modules: meta.requested.length > 0 || ws.models.size > 0,
            team,
          };
        },
      },
    }),
    ...lifecycleCommands({
      lifecycle: {
        deletion: (tenantId) => lifecycle.deletion(tenantId),
        requestDeletion: (tenantId, userId, confirmName) => lifecycle.requestDeletion(tenantId, userId, confirmName),
        cancelDeletion: (tenantId) => lifecycle.cancelDeletion(tenantId),
        isOwner: async (tenantId, userId) => (await identity.roleIn(tenantId, userId).catch(() => null)) === OWNER_ROLE,
      },
    }),
    ...supportCommands({
      support: {
        list: (tenantId) => db.tx(tenantId, (q) => grants.list(q)),
        decide: (tenantId, id, userId, approve) => db.tx(tenantId, (q) => grants.decide(q, id, userId, approve)),
        end: (tenantId, id) => db.tx(tenantId, (q) => grants.end(q, id)),
        activity: (tenantId) => db.tx(tenantId, (q) => grants.workspaceLog(q)),
        isOwner: async (tenantId, userId) => (await identity.roleIn(tenantId, userId).catch(() => null)) === OWNER_ROLE,
      },
    }),
    ...reportCommands(reportDeps),
    ...dashboardCommands({ ...reportDeps, personal: new PersonalDashboards(db, clock), pipeline }),
    ...viewCommands({ pipeline, personal: new PersonalViews(db, clock) }),
    ...layoutCommands({ pipeline }),
    ...roleCommands({ roles: access }),
    ...memberCommands({ members: identity, roles: access }),
    ...agentCommands({ agents: identity, roles: access }),
    ...workflowCommands({
      workflows: {
        ...workflowsPort(
          workflows,
          async (tenantId) => new Map((await identity.members(tenantId)).map((m) => [m.user.id, m.user.displayName])),
          async (ctx, object, id) => {
            await execute(ctx, 'records.get', { object, id });
          },
        ),
        webhookSecret: (tenantId, workflow) => triggers.webhookSecret(tenantId, workflow),
        rotateWebhookSecret: (tenantId, workflow) => triggers.rotateWebhookSecret(tenantId, workflow),
        connectorHook: (tenantId, workflow) => triggers.connectorHook(tenantId, workflow),
      },
      clock,
    }),
    ...connectionCommands({
      connections: {
        list: (tenantId) => connections.list(tenantId),
        define: async (tenantId, input, actor, version) => {
          const existing = (await connections.list(tenantId)).find(
            (c) => typeof input === 'object' && input !== null && c.key === (input as { key?: unknown }).key,
          );
          const checked = await connectors.checkConnection(tenantId, input, existing);
          return connections.define(tenantId, checked as Parameters<Connections['define']>[1], actor, version);
        },
        remove: (tenantId, key) => connections.remove(tenantId, key),
        test: async (tenantId, key) =>
          (await connections.list(tenantId)).find((c) => c.key === key)?.kind === 'connector'
            ? connectors.test(tenantId, key)
            : connections.test(tenantId, key),
        connectors: {
          startSignIn: (tenantId, key, actor) => connectors.startSignIn(tenantId, key, actor),
          finishSignIn: (tenantId, state, code, actor) => connectors.finishSignIn(tenantId, state, code, actor),
          signOut: (tenantId, key) => connectors.signOut(tenantId, key),
          pin: (tenantId, key) => connectors.pin(tenantId, key),
          abilities: (tenantId, connection) => connectors.abilities(tenantId, connection),
          run: (tenantId, key, action, input, opts) => connectors.run(tenantId, key, action, input, opts),
          describe: (tenantId, key, action, input) => connectors.describe(tenantId, key, action, input),
        },
      },
    }),
    ...connectorCommands({
      connectors: {
        list: (tenantId) => connectorStore.list(tenantId),
        get: (tenantId, source, key, version) => connectorStore.get(tenantId, source, key, version),
        check: (definition) => checkConnectorDefinition(definition),
        import: async (_tenantId, source, select) => {
          const r = await importApiDescription(source, {
            ...(params.allowPrivateNetworks ? { allowPrivateNetworks: true } : {}),
            ...(select ? { select } : {}),
          });
          return { ...r, issues: checkConnectorDefinition(r.definition).issues };
        },
        save: (tenantId, definition, actor, version) => connectorStore.save(tenantId, definition, actor, version),
        remove: (tenantId, key) => connectorStore.remove(tenantId, key),
        customAllowed: (tenantId) => switches.enabled('workspaceConnectors', tenantId),
      },
    }),
    ...workflowBuilderCommands({ pipeline, drafts: workflowDrafts, pin: (tenantId, key) => connectors.pin(tenantId, key) }),
    ...aiCommands({
      ai: {
        settings: (tenantId) => aiStore.settings(tenantId),
        configure: (tenantId, settings, actor) => aiStore.configure(tenantId, settings, actor),
        clear: (tenantId) => aiStore.clear(tenantId),
        month: (tenantId) => aiStore.month(tenantId),
        connectionKind: async (tenantId, key) => (await connections.list(tenantId)).find((c) => c.key === key)?.kind,
        configured: (tenantId) => ai.configured(tenantId),
      },
    }),
    ...(params.commands ? params.commands(services) : []),
    ...settingsCommands({ pipeline }),
    ...sandboxCommands({ sandboxes: new Sandboxes({ db, identity, pipeline, store, modules, files, settle: () => access.settle() }) }),
    ...sampleDataCommands({ samples: sampleData }),
    ...ratesCommands({
      settings,
      today: async (tenantId) => isoDateInZone(clock.now(), (await settings.get(tenantId)).timeZone),
      rates: {
        latest: (t, base, currencies, day) => rates.latest(t, base, currencies, day),
        currencies: (t, base, day) => rates.currencies(t, base, day),
        history: (t, from, to, limit) => rates.history(t, from, to, limit),
        set: (t, input, actor) => rates.set(t, input, actor),
        remove: (t, from, to, day) => rates.remove(t, from, to, day),
        ...(rateProvider
          ? {
              provider: rateProvider.name,
              refresh: async (tenantId: string) => {
                const last = lastRefresh.get(tenantId) ?? 0;
                if (clock.now().getTime() - last < 60_000)
                  throw new DomainError('CONFLICT', 'Rates were fetched less than a minute ago; try again shortly');
                lastRefresh.set(tenantId, clock.now().getTime());
                const s = await settings.get(tenantId);
                return refreshRates(rates, rateProvider, { bases: [s.locale.baseCurrency] });
              },
            }
          : {}),
      },
    }),
    ...workspaceCommands({
      settings,
      preferences,
      baseCurrencyLock,
      // A new time zone moves every schedule that uses the workspace's.
      onTimeZoneChanged: async (tenantId, actor) => {
        const meta = await store.load(tenantId);
        await triggers.sync(tenantId, meta.version, actor);
      },
    }),
  );
  const bus = new CommandBus(registry, undefined, (ctx, name) => switches.gateCommand(ctx.tenantId, name));
  late.bus = bus;
  late.registry = registry;
  return {
    db,
    events,
    workflows,
    triggers,
    connectors,
    connectorRegistry,
    settings,
    rates,
    refreshRates: async () => (rateProvider ? refreshRates(rates, rateProvider) : { stored: 0, failed: [] }),
    access,
    marketplace,
    identity,
    staff,
    console: new OperatorConsole({
      db,
      clock,
      staff,
      grants,
      registry: marketplace,
      workflows,
      components: (tenantId) => workspace(tenantId),
      suspensionChanged: (tenantId) => {
        suspension.forget(tenantId);
      },
    }),
    accounts: new ConsoleAccounts({
      db,
      clock,
      staff,
      identity,
      hooks: access.identityHooks(),
      mailer,
      webUrl: params.webUrl ?? 'http://localhost:5173',
    }),
    operations: new PlatformOperations({ db, clock, staff, switches, announcements }),
    consoleConnectors: new ConsoleConnectors({ staff, registry: connectorRegistry, network }),
    switches,
    announcements,
    lifecycle,
    sampleData,
    recalculations,
    files,
    records: repo,
    workspaceSuspended,
    oidc:
      params.oidc && params.oidc.providers.length > 0
        ? new OidcSignOn(db, clock, params.oidc.providers, params.oidc.redirectBase, params.oidc.fetch)
        : null,
    mailer,
    bus,
    registry,
    ai,
    mcpTools: mcpTools(registry),
    openApi: openApi(registry, { title: 'EpochWeave API', version: '1' }),
    workspace,
    close: async () => {
      await extensionDeps.host.close();
      await code.close();
      await db.close();
    },
  };
}
