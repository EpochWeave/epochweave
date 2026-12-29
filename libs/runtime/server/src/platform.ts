import { createNodeEngine } from '@ew/kernel';
import { AiGateway, AiStore } from '@ew/platform/ai-gateway';
import { mcpTools, openApi } from '@ew/platform/api-gen';
import { AccessControl, OpenFgaStore } from '@ew/platform/authz';
import { ChangePipeline, PgMetadataStore } from '@ew/platform/change-pipeline';
import { CommandBus, CommandRegistry, PublicPages } from '@ew/platform/commands';
import {
  Connections,
  ConnectorEngine,
  ConnectorRuntime,
  ConnectorStore,
  combinedConnectors,
  folderConnectors,
  loadConnectorDir,
  type OAuthApp,
} from '@ew/platform/connections';
import {
  metadataStorage,
  CapacityBook,
  RecordRepository,
  ExchangeRates,
  FrankfurterProvider,
  refreshRates,
  type RecordJson,
} from '@ew/platform/data';
import { DocumentService, drawPdf } from '@ew/platform/documents';
import { EventBus, EventRegistry, PLATFORM_EVENTS, moduleEventContract } from '@ew/platform/events';
import { FileService, S3Store } from '@ew/platform/files';
import { IdentityService, logMailer, OidcSignOn, UserPreferencesStore } from '@ew/platform/identity';
import { StaffService, SupportGrants } from '@ew/platform/staff';
import { TenantDatabase, WorkspaceSettingsStore } from '@ew/platform/tenancy';
import {
  Announcements,
  ConsoleAccounts,
  ConsoleConnectors,
  ConsoleInterfaces,
  OperatorConsole,
  PlatformOperations,
  PlatformSwitches,
} from '@ew/runtime/console';
import { ConnectorRegistry, InterfaceRegistry } from '@ew/runtime/registry';
import { CodeRunner, PluginHost } from '@ew/runtime/wasm-host';
import { stableUuid, WorkflowDrafts, WorkflowEngine, WorkflowTriggers } from '@ew/runtime/workflows';
import { documentPropsSchema, type DocumentProps } from '@ew/shared/contracts';
import { DomainError, systemClock } from '@ew/shared/utils';
import { httpCall } from './composition/adapters';
import { platformCommands } from './composition/commands';
import { moduleSources } from './composition/module-sources';
import { writeText, platformServices } from './composition/services';
import { suspensionCheck } from './composition/suspension';
import type { Platform, PlatformParams } from './composition/types';
import { workspaceViews } from './composition/workspace-view';
import { ExtensionRunner, type ExtensionDeps } from './extensions';
import { calculatedRecords } from './saving/calculated';
import { moneyConversions } from './saving/conversions';
import { linkedRecords } from './saving/linked-records';
import { Recalculations, requestRecalculation } from './saving/recalculations';
import { recordRules } from './saving/record-rules';
import { ownSchemaWork, remoteSchemaWork } from './schema/schema-work';
import { WorkspaceLifecycle } from './workspace/lifecycle';
import { NotificationStore, Notifier } from './workspace/notifications';
import { PgPublicPages } from './workspace/public-pages';
import { isUnseen, RecordNotices } from './workspace/record-notices';
import { SampleData } from './workspace/sample-data';

/** Everything the API and the worker need, wired once. Framework-free so it can be tested and reused. */
export async function createPlatform(params: PlatformParams): Promise<Platform> {
  const clock = params.clock ?? systemClock;
  const remote = 'url' in params.schema;
  const schema = 'url' in params.schema ? remoteSchemaWork(params.schema) : ownSchemaWork(params.schema.ownerUrl);
  const db = TenantDatabase.fromUrls(params.systemUrl, params.appUrl, schema);
  try {
    await schema.ready();
    await db.checkSystemLogin({ narrow: remote });
  } catch (e) {
    await Promise.all([db.close(), schema.close()]);
    throw e;
  }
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
  const interfaces = new InterfaceRegistry({
    db,
    clock,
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
    storage: metadataStorage(schema),
    // Workflow schedules and webhooks follow every metadata change (the worker heals misses).
    onApplied: async (tenantId, version, actor) => {
      await followers.triggers?.sync(tenantId, version, actor);
    },
  });
  const repo = new RecordRepository(db, clock);
  const capacity = new CapacityBook(db, clock);
  const files = new FileService(db, params.files && ('store' in params.files ? params.files.store : new S3Store(params.files)), clock);

  const workspace = workspaceViews({ store, modules, source, engine, clock });
  /** Who belongs to a workspace, by the name others know them by. */
  const people = async (tenantId: string) =>
    (await identity.members(tenantId)).map((m) => ({ id: m.user.id, name: m.user.displayName, email: m.user.email }));
  const documents = new DocumentService({
    people,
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

  const saving = { repo, workspace, settings, rates, clock };
  const linkedFor = linkedRecords(saving);
  const conversions = moneyConversions(saving);
  const calculated = calculatedRecords({ repo, workspace, db, linkedFor, conversions });
  const rules = recordRules({ ...saving, extensions, capacity, linkedFor, conversions, calculated });
  const recalculations = new Recalculations({
    db,
    clock,
    records: repo,
    models: async (tenantId) => (await workspace(tenantId)).models,
    access: (tenantId, actor) => access.for(tenantId, actor),
    recalculate: async (ctx, m, r) => (await calculated.workOut(ctx, m, r, true)) !== undefined,
    summing: async (tenantId, object) => {
      const { rules, models } = await workspace(tenantId);
      const targets = rules.summedBy(object, models.get(object)?.fields ?? []).map((s) => s.target);
      return [...new Set(targets)].filter((t) => rules.calculatedFields(t, models.get(t)?.fields ?? []).length > 0);
    },
  });
  const code = await CodeRunner.create();
  // Workflows run commands through the same bus as everyone else, as the person who caused them.
  const notifications = new NotificationStore(db);
  const notifier = new Notifier({
    store: notifications,
    members: (tenantId) => identity.members(tenantId),
    wishes: (userId) => preferences.get(userId),
    workspaceName: async (tenantId) => (await settings.get(tenantId)).name,
    mail: (to, subject, text) => mailer.send({ to, subject, text }),
    webUrl: params.webUrl ?? 'http://localhost:5173',
    now: () => clock.now(),
  });
  const recordNotices = new RecordNotices({
    db,
    clock,
    records: repo,
    workspace,
    timeZone: async (tenantId) => (await settings.get(tenantId)).timeZone,
    seenBy: async (tenantId, id, object, record) => {
      const actor = { type: 'user' as const, id };
      try {
        return (await execute({ tenantId, actor, access: access.for(tenantId, actor) }, 'records.get', {
          object,
          id: record,
        })) as RecordJson;
      } catch (e) {
        if (isUnseen(e)) return undefined;
        throw e;
      }
    },
    nameOf: async (tenantId, id) => (await people(tenantId)).find((x) => x.id === id)?.name,
    tell: (tenantId, userIds, n) => notifier.tell(tenantId, userIds, n),
  });
  const holding = async (tenantId: string, roles: readonly string[]): Promise<string[]> =>
    (await identity.members(tenantId)).filter((m) => roles.includes(m.role)).map((m) => m.user.id);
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
    write: (tenantId, actor, request) => writeText(ai, tenantId, actor, request),
    access: (tenantId, actor) => access.for(tenantId, actor),
    components: async (tenantId) => (await workspace(tenantId)).components,
    engine,
    clock,
    moduleEvents,
    taskEvents: {
      assigned: (tenantId, task) => notifier.assigned(tenantId, task),
      decided: (tenantId, task) => notifier.decided(tenantId, task),
    },
    notify: async (tenantId, n) => {
      const to = [...new Set([...n.people, ...(await holding(tenantId, n.roles))])];
      await notifier.tell(tenantId, to, {
        kind: 'message',
        title: n.title,
        body: n.text,
        ...(n.opens ? { link: n.opens } : {}),
        idFor: (u) => stableUuid(n.key, u),
      });
      return to.length;
    },
    // Whoever may change workflows can do something about one that stopped.
    runFailed: async (tenantId, run) => {
      const able: string[] = [];
      for (const m of await identity.members(tenantId))
        if (await access.for(tenantId, { type: 'user', id: m.user.id }).can('manageMetadata')) able.push(m.user.id);
      await notifier.runFailed(tenantId, able, run);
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
  for (const h of [...workflows.triggerHandlers(), ...workflows.moduleEventHandlers(), ...recordNotices.handlers()]) events.subscribe(h);

  const aiStore = new AiStore(db, clock);
  const ai = new AiGateway({
    store: aiStore,
    http: (tenantId, connection, call) => connections.http(tenantId, connection, call),
    ...(params.aiModel ? { direct: params.aiModel } : {}),
  });
  const services = platformServices({ db, clock, engine, pipeline, ai, source, settings, rates, execute, late });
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
  const sending = {
    interfaces,
    pipeline,
    repo,
    execute,
    models: async (tenantId: string) => (await workspace(tenantId)).models,
    together: <T>(ctx: Parameters<CommandBus['execute']>[0], save: () => Promise<T>) => rules.together?.(ctx, save) ?? save(),
    currency: async (tenantId: string) => (await settings.get(tenantId)).locale.baseCurrency,
  };
  const publicPages = new PublicPages({
    ...sending,
    store: new PgPublicPages(db),
    clock,
    access: (tenantId, id) => access.for(tenantId, { type: 'user', id }),
    settings: (tenantId) => settings.get(tenantId),
    logo: (tenantId) => settings.logo(tenantId),
    closed: async (tenantId) => (await workspaceSuspended(tenantId)) !== null,
    nameOf: async (tenantId, id) => (await people(tenantId)).find((x) => x.id === id)?.name,
    webUrl: params.webUrl ?? 'http://localhost:5173',
  });
  const registry = platformCommands({
    params,
    db,
    clock,
    engine,
    workspace,
    execute,
    services,
    identity,
    preferences,
    access,
    grants,
    settings,
    rates,
    rateProvider,
    notifications,
    lifecycle,
    sampleData,
    switches,
    store,
    pipeline,
    modules,
    source,
    marketplace,
    interfaces,
    repo,
    rules,
    linkedFor,
    capacity,
    recalculations,
    sending,
    publicPages,
    shared: async (ctx, m, record, target) => {
      const to = target.type === 'user' ? [target.id] : await holding(ctx.tenantId, [target.key]);
      await recordNotices.shared(ctx.tenantId, ctx.actor, m, record, to);
    },
    files,
    documents,
    people,
    documentLayout,
    workflows,
    workflowDrafts,
    triggers,
    connections,
    connectors,
    connectorStore,
    ai,
    aiStore,
  });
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
    interfaces,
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
    consoleInterfaces: new ConsoleInterfaces({ staff, registry: interfaces }),
    switches,
    announcements,
    lifecycle,
    sampleData,
    recalculations,
    publicPages,
    remind: () => recordNotices.remind(),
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
      await schema.close();
    },
  };
}
