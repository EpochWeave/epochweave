import { EngineError, type Engine, type ModelDefinition, type ModelElement, type ValueJson } from '@ew/kernel';
import type { AiGateway, AiStore } from '@ew/platform/ai-gateway';
import type { AccessControl } from '@ew/platform/authz';
import { type ChangePipeline, circleIssues, documentSetup, type PgMetadataStore } from '@ew/platform/change-pipeline';
import {
  agentCommands,
  type CommandBus,
  CommandRegistry,
  memberCommands,
  metadataCommands,
  moduleCommands,
  reportCommands,
  recordCommands,
  type RecordCommandDeps,
  bulkCommands,
  roleCommands,
  workflowCommands,
  connectorCommands,
  interfaceCommands,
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
  type CommandContext,
  type RecordRulesPort,
  lifecycleCommands,
  supportCommands,
} from '@ew/platform/commands';
import {
  type Connections,
  type ConnectorRuntime,
  type ConnectorStore,
  checkConnectorDefinition,
  importApiDescription,
} from '@ew/platform/connections';
import {
  type CapacityBook,
  PersonalViews,
  PersonalDashboards,
  type RecordRepository,
  type ExchangeRates,
  refreshRates,
  type RateProvider,
} from '@ew/platform/data';
import type { DocumentService } from '@ew/platform/documents';
import type { FileService } from '@ew/platform/files';
import { type IdentityService, OWNER_ROLE, type UserPreferencesStore } from '@ew/platform/identity';
import type { ResolvedComponent } from '@ew/platform/layering';
import type { SupportGrants } from '@ew/platform/staff';
import type { TenantDatabase, WorkspaceSettingsStore } from '@ew/platform/tenancy';
import type { PlatformSwitches } from '@ew/runtime/console';
import { RecordRules } from '@ew/runtime/flows';
import type { InterfaceRegistry, ModuleRegistry } from '@ew/runtime/registry';
import type { WorkflowDrafts, WorkflowEngine, WorkflowTriggers } from '@ew/runtime/workflows';
import { type DocumentProps, type FieldProps, type ModelProps, type ReportProps, reportPropsSchema } from '@ew/shared/contracts';
import { DomainError, isoDateInZone, type Clock } from '@ew/shared/utils';
import type { LinkedFor } from '../saving/linked-records';
import type { Recalculations } from '../saving/recalculations';
import type { WorkspaceLifecycle } from '../workspace/lifecycle';
import type { NotificationStore } from '../workspace/notifications';
import type { SampleData } from '../workspace/sample-data';
import { Sandboxes } from '../workspace/sandboxes';
import { WorkspaceSetupStore } from '../workspace/setup';
import { workflowsPort } from './adapters';
import type { ModuleSources } from './module-sources';
import type { WorkspaceView, PlatformParams, PlatformServices } from './types';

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

/** The platform's parts that its commands act through. */
interface CommandParts {
  readonly params: Pick<PlatformParams, 'allowPrivateNetworks' | 'commands'>;
  readonly db: TenantDatabase;
  readonly clock: Clock;
  readonly engine: Engine;
  readonly workspace: (tenantId: string) => Promise<WorkspaceView>;
  readonly execute: CommandBus['execute'];
  readonly services: PlatformServices;
  // People and what they may do
  readonly identity: IdentityService;
  readonly preferences: UserPreferencesStore;
  readonly access: AccessControl;
  readonly grants: SupportGrants;
  // The workspace
  readonly settings: WorkspaceSettingsStore;
  readonly rates: ExchangeRates;
  readonly rateProvider: RateProvider | null;
  readonly notifications: NotificationStore;
  readonly lifecycle: WorkspaceLifecycle;
  readonly sampleData: SampleData;
  readonly switches: PlatformSwitches;
  // Its metadata and the modules it can install
  readonly store: PgMetadataStore;
  readonly pipeline: ChangePipeline;
  readonly modules: ModuleSources['modules'];
  readonly source: ModuleSources['source'];
  readonly marketplace: ModuleRegistry;
  readonly interfaces: InterfaceRegistry;
  // Records
  readonly repo: RecordRepository;
  readonly rules: RecordRulesPort;
  readonly linkedFor: LinkedFor;
  readonly capacity: CapacityBook;
  readonly recalculations: Recalculations;
  readonly shared: NonNullable<RecordCommandDeps['shared']>;
  readonly files: FileService;
  readonly documents: DocumentService;
  readonly people: (tenantId: string) => Promise<readonly { readonly id: string; readonly name: string; readonly email: string }[]>;
  readonly documentLayout: (tenantId: string, id: string) => Promise<DocumentProps>;
  // Automation and outside services
  readonly workflows: WorkflowEngine;
  readonly workflowDrafts: WorkflowDrafts;
  readonly triggers: WorkflowTriggers;
  readonly connections: Connections;
  readonly connectors: ConnectorRuntime;
  readonly connectorStore: ConnectorStore;
  readonly ai: AiGateway;
  readonly aiStore: AiStore;
}

/** Every command of the platform, and those the apps add. */
export function platformCommands(parts: CommandParts): CommandRegistry {
  const { params, db, clock, engine, workspace, execute, services } = parts;
  const { identity, preferences, access, grants, people } = parts;
  const { settings, rates, rateProvider, notifications, lifecycle, sampleData, switches } = parts;
  const { store, pipeline, modules, source, marketplace, interfaces } = parts;
  const { repo, linkedFor, capacity, recalculations, files, documents, documentLayout } = parts;
  const { workflows, workflowDrafts, triggers, connections, connectors, connectorStore, ai, aiStore } = parts;
  const setupStore = new WorkspaceSetupStore(db);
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
    people,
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
  // A workspace may ask for fresh rates at most once a minute.
  const lastRefresh = new Map<string, number>();
  return new CommandRegistry().register(
    ...recordCommands({
      repo,
      models: async (tenantId) => (await workspace(tenantId)).models,
      rules: parts.rules,
      files,
      people,
      shared: parts.shared,
    }),
    ...bulkCommands({ models: async (tenantId) => (await workspace(tenantId)).models, repo: parts.repo, rules: parts.rules, execute }),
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
    ...layoutCommands({ pipeline, interfaces }),
    ...roleCommands({ roles: access, models: async (tenantId) => (await workspace(tenantId)).models }),
    ...memberCommands({ members: identity, roles: access }),
    ...agentCommands({ agents: identity, roles: access }),
    ...workflowCommands({
      models: async (tenantId) => (await workspace(tenantId)).models,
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
    ...interfaceCommands({
      interfaces,
      pipeline,
      repo,
      execute,
      models: async (tenantId) => (await workspace(tenantId)).models,
      together: (ctx, save) => parts.rules.together?.(ctx, save) ?? save(),
      currency: async (tenantId) => (await settings.get(tenantId)).locale.baseCurrency,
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
    ...sandboxCommands({
      sandboxes: new Sandboxes({
        db,
        identity,
        pipeline,
        store,
        modules,
        files,
        hideSetup: (tenantId) => setupStore.dismiss(tenantId, true, clock.now()),
        settle: () => access.settle(),
      }),
    }),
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
}
