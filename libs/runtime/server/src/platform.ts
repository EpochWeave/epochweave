import { buildSchema, type GraphQLSchema } from 'graphql';
import {
  moduleEventType,
  scenarioSchema,
  type FieldProps,
  type Layer,
  type ReportProps,
  reportPropsSchema,
  type ModuleEventContract,
  type ScenarioInput,
  type ScenarioResult,
} from '@ew/shared/contracts';
import type { ResolvedComponent } from '@ew/platform/layering';
import { ChangePipeline, PgMetadataStore, type ModuleLayers } from '@ew/platform/change-pipeline';
import { AccessControl, AUTHZ_MIGRATIONS, OpenFgaStore, type RelationshipStore } from '@ew/platform/authz';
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
  workspaceCommands,
  connectionCommands,
  viewCommands,
  layoutCommands,
  aiCommands,
  type AnyCommand,
  type CommandContext,
  type MetadataPipeline,
  type RecordRulesPort,
} from '@ew/platform/commands';
import {
  metadataStorage,
  objectModels,
  PersonalViews,
  PERSONAL_VIEWS_MIGRATIONS,
  RecordRepository,
  type ObjectModel,
  type TxReader,
  type WriteGuards,
} from '@ew/platform/data';
import { graphqlPlan, mcpTools, openApi, type GraphqlPlan, type McpTool } from '@ew/platform/api-gen';
import { IDENTITY_MIGRATIONS, IdentityService } from '@ew/platform/identity';
import { EVENTS_MIGRATIONS, EventBus, EventRegistry, PLATFORM_EVENTS, moduleEventContract } from '@ew/platform/events';
import { resolveLayers } from '@ew/platform/layering';
import { PLATFORM_MIGRATIONS, TenantDatabase, WorkspaceSettingsStore } from '@ew/platform/tenancy';
import type { SecretBox } from '@ew/platform/secrets';
import { CONNECTIONS_MIGRATIONS, Connections, type HttpCall } from '@ew/platform/connections';
import { RecordRules, ScenarioRunner, dayIn, sameValue, sequenceFormat, type LinkedRecords } from '@ew/runtime/flows';
import { AI_MIGRATIONS, AiGateway, AiStore, type DirectModel } from '@ew/platform/ai-gateway';
import { WORKFLOW_MIGRATIONS, WorkflowEngine, WorkflowTriggers } from '@ew/runtime/workflows';
import { DirectoryModuleSource, registryModuleLayers } from '@ew/runtime/module-host';
import { CodeRunner, PluginHost } from '@ew/runtime/wasm-host';
import { ExtensionRunner, extensionsOf, type ExtensionDeps, type InstalledExtension } from './extensions';
import { createNodeEngine, type Engine, type ModelDefinition, type ValueJson } from '@ew/kernel';
import { DomainError, systemClock, type Clock } from '@ew/shared/utils';

export interface WorkspaceView {
  readonly version: number;
  readonly components: ReadonlyMap<string, ResolvedComponent>;
  readonly models: ReadonlyMap<string, ObjectModel>;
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
  readonly settings: WorkspaceSettingsStore;
  readonly access: AccessControl;
  readonly identity: IdentityService;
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
  /** OpenFGA to connect to, or a ready relationship store. */
  readonly openFga:
    { readonly apiUrl: string; readonly storeName: string; readonly apiToken?: string } | { readonly store: RelationshipStore };
  readonly clock?: Clock;
  readonly engine?: Engine;
  /** Where extension log lines go. */
  readonly extensionLog?: ExtensionDeps['log'];
  /** Seals secrets at rest (webhook and connection secrets). Without it those are refused. */
  readonly secrets?: SecretBox;
  /** Development and tests only: let connections reach private addresses and plain http. */
  readonly allowPrivateNetworks?: boolean;
  /** Tests and evals: answer every model call with this instead of the workspace's provider. */
  readonly aiModel?: DirectModel;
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
}

export async function createPlatform(params: PlatformParams): Promise<Platform> {
  const clock = params.clock ?? systemClock;
  const db = TenantDatabase.fromUrls(params.ownerUrl, params.appUrl);
  await db.migrate([
    ...PLATFORM_MIGRATIONS,
    ...IDENTITY_MIGRATIONS,
    ...EVENTS_MIGRATIONS,
    ...AUTHZ_MIGRATIONS,
    ...WORKFLOW_MIGRATIONS,
    ...CONNECTIONS_MIGRATIONS,
    ...PERSONAL_VIEWS_MIGRATIONS,
    ...AI_MIGRATIONS,
  ]);
  const relationships = 'store' in params.openFga ? params.openFga.store : await OpenFgaStore.connect(params.openFga);
  const access = new AccessControl(db, relationships);
  const identity = new IdentityService(db, clock, access.identityHooks());
  const engine = params.engine ?? (await createNodeEngine());
  const source = new DirectoryModuleSource(params.registryDir);
  const modules: ModuleLayers = registryModuleLayers(source);
  // Every event any registry module declares. A type and version means one thing: two modules
  // (or two versions of one) declaring it differently is a broken registry.
  const moduleEvents: ModuleEventContract[] = [];
  for (const m of await source.available()) {
    for (const e of m.events.publishes) {
      const type = moduleEventType(m.key, e.name);
      const same = moduleEvents.find((x) => x.type === type && x.version === e.version);
      if (same && JSON.stringify(same.payload) !== JSON.stringify(e.payload))
        throw new Error(`Module event ${type}@${String(e.version)} is declared with different payloads`);
      if (!same) moduleEvents.push({ ...e, module: m.key, type });
    }
  }
  const store = new PgMetadataStore(db);
  const settings = new WorkspaceSettingsStore(db);
  const connections = new Connections(db, params.secrets, {
    clock,
    ...(params.allowPrivateNetworks ? { allowPrivateNetworks: true } : {}),
  });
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

  const cache = new Map<string, WorkspaceView>();
  async function workspace(tenantId: string): Promise<WorkspaceView> {
    const meta = await store.load(tenantId);
    const hit = cache.get(tenantId);
    if (hit?.version === meta.version) return hit;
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
      extensions: extensionsOf(manifests),
      rules: new RecordRules(components, engine, clock),
      graphql: { ...plan, schema: buildSchema(plan.sdl) },
    };
    cache.set(tenantId, view);
    return view;
  }

  // Extensions: sandboxed plugins of installed modules, with host functions scoped to each call.
  const late: { bus?: CommandBus } = {};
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
    http: (tenantId, connection, call) => connections.http(tenantId, connection, httpCall(call)),
  };
  const extensions = new ExtensionRunner(extensionDeps);

  // The workspace's flows and validation models, for the record commands.
  const rulesOf = async (tenantId: string): Promise<RecordRules> => (await workspace(tenantId)).rules;
  // Linked records the object's rules read, as the caller sees them: a record the caller may not
  // read is empty to the rule, so rules never reveal more than the person could open.
  // Aggregates count across the whole workspace, whatever the caller may read: a rule such as "no
  // double booking" must see every booking to hold. Only the rule's own message reaches the caller
  // (ADR 0016).
  const linkedFor = async (
    ctx: CommandContext,
    m: ObjectModel,
    values: Readonly<Record<string, unknown>>,
    id?: string,
    // Inside a write's transaction, aggregates are read on its connection (ADR 0021).
    tx?: TxReader,
  ): Promise<LinkedRecords> => {
    const view = await workspace(ctx.tenantId);
    const out: Record<string, unknown> = {};
    const days = view.rules.daysFor(m.object.key);
    if (days.length > 0) {
      // A date-time's calendar day, as the workspace sees it.
      const timeZone = (await settings.get(ctx.tenantId)).timeZone;
      for (const d of days) out[d.name] = dayIn(values[d.field], timeZone);
    }
    for (const { name, spec } of view.rules.aggregatesFor(m.object.key)) {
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
    for (const k of view.rules.linkedFields(m.object.key)) {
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
    for (const { link, sub } of view.rules.deepLinks(m.object.key)) {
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
    const timeZone = (await settings.get(ctx.tenantId)).timeZone;
    return due.flatMap((f) => {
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
  const rulesPort: RecordRulesPort = {
    // Order on save: extensions prepare values, flows and validation models check, extensions validate.
    prepareCreate: async (ctx, m, values) => {
      const prepared = await extensions.prepare(ctx, m.object.key, 'create', values);
      const out = (await rulesOf(ctx.tenantId)).prepareCreate(m.object.key, m.fields, prepared, await linkedFor(ctx, m, prepared));
      await extensions.validate(ctx, m.object.key, 'create', out);
      return out;
    },
    checkUpdate: async (ctx, m, current, changes) => {
      const merged = await extensions.prepare(ctx, m.object.key, 'update', { ...current.values, ...changes }, current.values);
      const next: Record<string, unknown> = { ...changes };
      for (const [k, v] of Object.entries(merged)) if (JSON.stringify(v) !== JSON.stringify(current.values[k])) next[k] = v;
      const saved = (await rulesOf(ctx.tenantId)).checkUpdate(
        m.object.key,
        m.fields,
        current.values,
        next,
        await linkedFor(ctx, m, { ...current.values, ...next }, current.id),
      );
      await extensions.validate(ctx, m.object.key, 'update', { ...current.values, ...saved }, current.values);
      return saved;
    },
    // A line of a document changed: recalculate the document it belongs to (ADR 0019). Runs after the
    // line is saved, so the document's aggregates see it; retried when someone saves the document meanwhile.
    afterChange: async (ctx, m, values, before) => {
      const view = await workspace(ctx.tenantId);
      for (const f of m.fields) {
        if (f.type !== 'relation' || f.parent !== true || f.target === undefined) continue;
        const pm = view.models.get(f.target);
        if (!pm || view.rules.calculatedFields(pm.object.key, pm.fields).length === 0) continue;
        const ids = new Set([values?.[f.key], before?.[f.key]].filter((x): x is string => typeof x === 'string'));
        for (const id of ids) {
          for (let attempt = 0; attempt < 3; attempt++) {
            const r = await repo.get({ tenantId: ctx.tenantId, actor: ctx.actor }, pm, id);
            if (!r) break;
            const next = view.rules.calculate(pm.object.key, pm.fields, r.values, await linkedFor(ctx, pm, r.values, r.id));
            const changes: Record<string, unknown> = {};
            for (const k of view.rules.calculatedFields(pm.object.key, pm.fields))
              if (!sameValue(next[k], r.values[k])) changes[k] = next[k];
            if (Object.keys(changes).length === 0) break;
            try {
              await repo.update({ tenantId: ctx.tenantId, actor: ctx.actor }, pm, r.id, r.version, changes);
              break;
            } catch (e) {
              if (!(e instanceof DomainError && e.code === 'VERSION_CONFLICT') || attempt === 2) throw e;
            }
          }
        }
      }
    },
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
    recalculate: async (ctx, m, r) => {
      const view = await workspace(ctx.tenantId);
      const calculated = view.rules.calculatedFields(m.object.key, m.fields);
      if (calculated.length === 0) return r;
      const next = view.rules.calculate(m.object.key, m.fields, r.values, await linkedFor(ctx, m, r.values, r.id));
      const changes: Record<string, unknown> = {};
      for (const k of calculated) if (!sameValue(next[k], r.values[k])) changes[k] = next[k];
      if (Object.keys(changes).length === 0) return r;
      return repo.update({ tenantId: ctx.tenantId, actor: ctx.actor }, m, r.id, r.version, changes);
    },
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
  const workflows = new WorkflowEngine({
    db,
    execute,
    code,
    extension: (ctx, ref, input) => extensions.step(ctx, ref, input),
    http: (tenantId, connection, call) => connections.http(tenantId, connection, call),
    email: (tenantId, connection, msg) => connections.email(tenantId, connection, msg),
    access: (tenantId, actor) => access.for(tenantId, actor),
    components: async (tenantId) => (await workspace(tenantId)).components,
    engine,
    clock,
    moduleEvents,
  });
  const triggers = new WorkflowTriggers({
    db,
    engine: workflows,
    components: async (tenantId) => (await workspace(tenantId)).components,
    timeZone: async (tenantId) => (await settings.get(tenantId)).timeZone,
    ...(params.secrets ? { secrets: params.secrets } : {}),
    clock,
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
  const services: PlatformServices = {
    pipeline,
    ai,
    scenarios: async (tenantId, changeSet, scenarios) => {
      const preview = await pipeline.preview(tenantId, changeSet);
      if (!preview.components || !(preview.report as { ok: boolean }).ok) return { report: preview.report, results: [] };
      const runner = new ScenarioRunner(preview.components, engine, clock, (await settings.get(tenantId)).timeZone);
      return { report: preview.report, results: await runner.run(scenarios.map((x) => scenarioSchema.parse(x))) };
    },
  };

  const registry = new CommandRegistry().register(
    ...recordCommands({ repo, models: async (tenantId) => (await workspace(tenantId)).models, rules: rulesPort }),
    ...metadataCommands({ pipeline }),
    ...moduleCommands({ catalog: source }),
    ...reportCommands({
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
      evaluate: (formulas, types, values) => {
        const model = {
          elements: [
            ...Object.entries(types).map(([name, type]) => ({ kind: 'input', name, type })),
            ...formulas.map((f) => ({ kind: 'value', name: f.id, formula: f.formula })),
          ],
        };
        return engine.evaluate(model as unknown as ModelDefinition, values as Record<string, ValueJson>, {
          asOf: clock.now().toISOString().slice(0, 10),
        }).outputs as Record<string, unknown>;
      },
    }),
    ...viewCommands({ pipeline, personal: new PersonalViews(db, clock) }),
    ...layoutCommands({ pipeline }),
    ...roleCommands({ roles: access }),
    ...memberCommands({ members: identity, roles: access }),
    ...agentCommands({ agents: identity, roles: access }),
    ...workflowCommands({
      workflows: {
        ...workflowsPort(workflows),
        webhookSecret: (tenantId, workflow) => triggers.webhookSecret(tenantId, workflow),
        rotateWebhookSecret: (tenantId, workflow) => triggers.rotateWebhookSecret(tenantId, workflow),
      },
    }),
    ...connectionCommands({
      connections: {
        list: (tenantId) => connections.list(tenantId),
        define: (tenantId, input, actor, version) =>
          connections.define(tenantId, input as Parameters<Connections['define']>[1], actor, version),
        remove: (tenantId, key) => connections.remove(tenantId, key),
        test: (tenantId, key) => connections.test(tenantId, key),
      },
    }),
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
    ...workspaceCommands({
      settings,
      // A new time zone moves every schedule that uses the workspace's.
      onTimeZoneChanged: async (tenantId, actor) => {
        const meta = await store.load(tenantId);
        await triggers.sync(tenantId, meta.version, actor);
      },
    }),
  );
  const bus = new CommandBus(registry);
  late.bus = bus;
  return {
    db,
    events,
    workflows,
    triggers,
    settings,
    access,
    identity,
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

/** The engine's methods the workflow commands use (bound, so they keep `this`). */
function workflowsPort(
  w: WorkflowEngine,
): Omit<Parameters<typeof workflowCommands>[0]['workflows'], 'webhookSecret' | 'rotateWebhookSecret'> {
  return {
    startManually: (ctx, workflow, recordId) => w.startManually(ctx, workflow, recordId),
    tasks: (ctx) => w.tasks(ctx),
    answer: (ctx, taskId, answer) => w.answer(ctx, taskId, answer),
    runs: (tenantId, filter) => w.runs(tenantId, filter),
    run: (tenantId, runId) => w.run(tenantId, runId),
    cancel: (tenantId, runId) => w.cancel(tenantId, runId),
  };
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

/** A web API call from a plugin, checked into the shape the connection client takes. */
function httpCall(r: { method: string; path: string; query?: unknown; headers?: unknown; body?: unknown }): HttpCall {
  const method = METHODS.find((m) => m === r.method.toUpperCase());
  if (!method) throw new Error(`method must be one of ${METHODS.join(', ')}`);
  const strings = (v: unknown, what: string): Record<string, string> | undefined => {
    if (v === undefined || v === null) return undefined;
    if (typeof v !== 'object' || Array.isArray(v) || !Object.values(v).every((x) => typeof x === 'string'))
      throw new Error(`${what} must map names to text`);
    return v as Record<string, string>;
  };
  const query = strings(r.query, 'query');
  const headers = strings(r.headers, 'headers');
  return {
    method,
    path: r.path,
    ...(query ? { query } : {}),
    ...(headers ? { headers } : {}),
    ...(r.body !== undefined ? { body: r.body } : {}),
  };
}
