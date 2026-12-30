import {
  changeSetInputSchema,
  modelPropsSchema,
  type Actor,
  type ChangeSetInput,
  type Layer,
  type LayerEntry,
  type ModuleEventContract,
} from '@ew/shared/contracts';
import { conflictKey, mergeUpgrade, resolveLayers, type ResolvedComponent } from '@ew/platform/layering';
import { EngineError, type Engine, type ModelDefinition, type ModelElement } from '@ew/kernel';
import { DomainError, stableStringify, type Clock } from '@ew/shared/utils';
import { circleIssues, objectsToRecalculate } from '../domain/calculation-checks';
import { documentIssues } from '../domain/document-checks';
import { linkIssues } from '../domain/link-checks';
import { sampleIssues } from '../domain/sample-checks';
import { workflowIssues } from './workflow-checks';
import { reportFormulaIssues } from './report-checks';
import {
  destructiveChanges,
  diffComponents,
  flowIssues,
  propsIssues,
  recordModelIssues,
  referenceIssues,
  resolutionIssues,
} from '../domain/checks';
import type { ChangeReport, Issue, ModelCheck } from '../domain/report';
import { removeEntry, upsertEntry } from '../domain/tenant-layer';
import type { MetadataStore, MetadataVersion, ModuleLayers, PlannedModule, StoragePort, WorkspaceMetadata } from './ports';

const TENANT_LAYER = 'tenant';

interface Candidate {
  readonly requested: readonly string[];
  readonly modules: readonly PlannedModule[];
  readonly tenantEntries: readonly LayerEntry[];
  readonly components: ReadonlyMap<string, ResolvedComponent>;
  readonly issues: Issue[];
}

export interface ResolvedMetadata {
  readonly version: number;
  readonly modules: readonly PlannedModule[];
  readonly components: readonly ResolvedComponent[];
  readonly tenantEntries: readonly LayerEntry[];
  /** Events the installed modules publish: what workflows can start from. */
  readonly events: readonly ModuleEventContract[];
}

export interface ApplyResult {
  readonly version: number;
  readonly report: ChangeReport;
}

function keyOf(requested: string): string {
  const at = requested.indexOf('@');
  return at < 0 ? requested : requested.slice(0, at);
}

/** Stop a change that removes stored data until someone approves it, naming what goes as people know it. */
function refuseSilentLoss(
  report: ChangeReport,
  after: ReadonlyMap<string, { readonly props: Readonly<Record<string, unknown>> }>,
  approved: boolean | undefined,
): void {
  if (report.destructive.length === 0 || approved === true) return;
  const removed = new Map(report.diff.map((d) => [d.componentId, d.before]));
  const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
  const names = report.destructive.map((id) => {
    const props = removed.get(id);
    const object = text(props?.['object']);
    if (object === undefined) return text(props?.['labelPlural']) ?? id;
    const of = after.get(`object:${object}`)?.props ?? removed.get(`object:${object}`);
    return `${text(props?.['label']) ?? id} of ${text(of?.['labelPlural']) ?? object}`;
  });
  throw new DomainError(
    'DESTRUCTIVE_CHANGE_NEEDS_APPROVAL',
    `This change removes stored data (${names.join(', ')}); approve it explicitly`,
    { report },
  );
}

/**
 * The single path for every metadata change, whoever makes it (a person, the AI, a module install).
 * A change set is checked against the whole workspace as it would be after the change: schemas,
 * layering rules, references, every affected calculation model (type check and examples) and data
 * loss. Nothing is stored unless the report has no error; each applied change set is a new version
 * that can be rolled back.
 */
export class ChangePipeline {
  constructor(
    private readonly deps: {
      store: MetadataStore;
      modules: ModuleLayers;
      engine: Engine;
      clock: Clock;
      storage?: StoragePort;
      /** Called after a new version is stored (e.g. to sync workflow schedules). Its failure does not undo the change. */
      onApplied?: (tenantId: string, version: number, actor: Actor) => Promise<void>;
    },
  ) {}

  private async refuseWithdrawn(key: string, version: string, issues: Issue[]): Promise<void> {
    const reason = await this.deps.modules.withdrawn?.(key, version);
    if (reason !== undefined)
      issues.push({
        severity: 'error',
        code: 'INVALID_CHANGE',
        message: `${key} ${version} was withdrawn from the marketplace: ${reason}`,
      });
  }

  /** Check a change set without storing anything. */
  async check(tenantId: string, input: unknown): Promise<ChangeReport> {
    const current = await this.deps.store.load(tenantId);
    return (await this.evaluate(current, input)).report;
  }

  /**
   * Check a change set and return the metadata the workspace would have after it, for previews and
   * for scenario tests that run on the proposed metadata before anything is stored.
   */
  async preview(tenantId: string, input: unknown): Promise<{ report: ChangeReport; components?: ReadonlyMap<string, ResolvedComponent> }> {
    const current = await this.deps.store.load(tenantId);
    const { report, candidate } = await this.evaluate(current, input);
    return { report, ...(candidate ? { components: candidate.components } : {}) };
  }

  /** Check and store a change set as the next version. Throws VALIDATION_FAILED with the report on errors. */
  async apply(tenantId: string, input: unknown, actor: Actor, expectedVersion: number): Promise<ApplyResult> {
    const current = await this.deps.store.load(tenantId);
    const { report, candidate, parsed } = await this.evaluate(current, input);
    if (!report.ok || candidate === undefined || parsed === undefined) {
      throw new DomainError('VALIDATION_FAILED', 'The change set has problems; nothing was changed', { report });
    }
    refuseSilentLoss(report, candidate.components, parsed.approveDestructive);
    return this.commit(current, candidate, report, actor, parsed, expectedVersion);
  }

  /**
   * Restore the metadata of an earlier version, as a new version that goes through every check. What was
   * added since then goes with the data in it, so that needs the same approval as any other change.
   */
  async rollback(
    tenantId: string,
    toVersion: number,
    actor: Actor,
    expectedVersion: number,
    approveDestructive = false,
  ): Promise<ApplyResult> {
    const history = await this.deps.store.history(tenantId);
    const target = history.find((v) => v.version === toVersion);
    if (!target) throw new DomainError('NOT_FOUND', `Version ${toVersion} does not exist`);
    const current = await this.deps.store.load(tenantId);
    const candidate = await this.build(target.snapshot.requested, target.snapshot.tenantEntries, new Set());
    const report = await this.report(current, candidate, new Set(candidate.components.keys()), true);
    if (!report.ok)
      throw new DomainError('VALIDATION_FAILED', `Version ${toVersion} no longer passes the checks; nothing was changed`, { report });
    refuseSilentLoss(report, candidate.components, approveDestructive);
    return this.commit(
      current,
      candidate,
      report,
      actor,
      { title: `Roll back to version ${toVersion}`, source: 'user', ops: [], ...(approveDestructive ? { approveDestructive } : {}) },
      expectedVersion,
    );
  }

  /**
   * The workspace's effective metadata as of its current version: every component after layering,
   * with the layer that defined it and the layer behind each property's value (for editors that
   * show what a customization overrides), and the workspace's own layer entries.
   */
  async resolved(tenantId: string): Promise<ResolvedMetadata> {
    const current = await this.deps.store.load(tenantId);
    const c = await this.build(current.requested, current.tenantEntries, new Set());
    return {
      version: current.version,
      modules: c.modules,
      components: [...c.components.values()],
      tenantEntries: current.tenantEntries,
      events: (await this.deps.modules.events?.(c.modules))?.publishes ?? [],
    };
  }

  history(tenantId: string): Promise<MetadataVersion[]> {
    return this.deps.store.history(tenantId);
  }

  private async commit(
    current: WorkspaceMetadata,
    candidate: Candidate,
    report: ChangeReport,
    actor: Actor,
    input: ChangeSetInput,
    expectedVersion: number,
  ): Promise<ApplyResult> {
    const version = current.version + 1;
    const next: WorkspaceMetadata = {
      tenantId: current.tenantId,
      version,
      requested: candidate.requested,
      tenantEntries: candidate.tenantEntries,
    };
    const record: MetadataVersion = {
      tenantId: current.tenantId,
      version,
      at: this.deps.clock.now().toISOString(),
      actor,
      title: input.title,
      source: input.source,
      ops: input.ops,
      report,
      snapshot: { requested: candidate.requested, modules: candidate.modules, tenantEntries: candidate.tenantEntries },
    };
    const before = await this.build(current.requested, current.tenantEntries, new Set()).then(
      (b) => b.components,
      () => new Map<string, ResolvedComponent>(),
    );
    // Storage first: additive steps are harmless if the commit then fails; destructive ones need approval.
    await this.deps.storage?.apply(current.tenantId, candidate.components, { approveDestructive: input.approveDestructive === true });
    await this.deps.store.commit(next, expectedVersion, record, objectsToRecalculate(before, candidate.components));
    // The change is stored; followers that fail here catch up on their own later.
    await this.deps.onApplied?.(current.tenantId, version, actor).catch(() => undefined);
    return { version, report };
  }

  private async evaluate(
    current: WorkspaceMetadata,
    input: unknown,
  ): Promise<{ report: ChangeReport; candidate?: Candidate; parsed?: ChangeSetInput }> {
    const parsed = changeSetInputSchema.safeParse(input);
    if (!parsed.success) {
      const issues: Issue[] = parsed.error.issues.map((i) => ({
        severity: 'error',
        code: 'INVALID_CHANGE',
        message: `${i.path.join('.')}: ${i.message}`,
      }));
      return { report: { ok: false, issues, diff: [], models: [], destructive: [] } };
    }
    const cs = parsed.data;
    let requested = [...current.requested];
    let tenantEntries: LayerEntry[] = [...current.tenantEntries];
    const changedIds = new Set<string>();
    const pre: Issue[] = [];
    let upgrade: { key: string; version: string; resolutions: Readonly<Record<string, 'keepTenant' | 'takeModule'>> } | undefined;

    for (const op of cs.ops) {
      switch (op.op) {
        case 'upsertEntry':
          tenantEntries = upsertEntry(tenantEntries, op.entry);
          changedIds.add(op.entry.id);
          break;
        case 'removeEntry':
          tenantEntries = removeEntry(tenantEntries, op.id);
          changedIds.add(op.id);
          break;
        case 'installModule':
          await this.refuseWithdrawn(op.module, op.version, pre);
          requested = [...requested.filter((r) => keyOf(r) !== op.module), `${op.module}@${op.version}`];
          break;
        case 'uninstallModule':
          if (!requested.some((r) => keyOf(r) === op.module)) {
            pre.push({ severity: 'error', code: 'INVALID_CHANGE', message: `${op.module} is not installed in this workspace` });
          }
          requested = requested.filter((r) => keyOf(r) !== op.module);
          break;
        case 'upgradeModule':
          if (!requested.some((r) => keyOf(r) === op.module)) {
            pre.push({ severity: 'error', code: 'INVALID_CHANGE', message: `${op.module} is not installed in this workspace` });
          }
          await this.refuseWithdrawn(op.module, op.version, pre);
          requested = [...requested.filter((r) => keyOf(r) !== op.module), `${op.module}@${op.version}`];
          upgrade = { key: op.module, version: op.version, resolutions: op.resolutions ?? {} };
          break;
      }
    }

    let candidate: Candidate;
    try {
      if (upgrade !== undefined) {
        const merged = await this.upgradeTenant(current, requested, tenantEntries, upgrade);
        tenantEntries = merged.tenantEntries;
        pre.push(...merged.issues);
      }
      candidate = await this.build(requested, tenantEntries, changedIds);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      return {
        report: {
          ok: false,
          issues: [...pre, { severity: 'error', code: 'MODULE_NOT_AVAILABLE', message }],
          diff: [],
          models: [],
          destructive: [],
        },
      };
    }
    for (const op of cs.ops) {
      if (op.op !== 'uninstallModule') continue;
      const still = await this.deps.modules.requiredBy(op.module, candidate.modules);
      if (still.length > 0)
        pre.push({
          severity: 'error',
          code: 'MODULE_STILL_REQUIRED',
          message: `${op.module} cannot be uninstalled: ${still.join(', ')} require it`,
        });
    }
    candidate.issues.unshift(...pre);
    const report = await this.report(
      current,
      candidate,
      changedIds,
      cs.ops.some((o) => o.op !== 'upsertEntry' && o.op !== 'removeEntry'),
    );
    return { report, candidate, parsed: cs };
  }

  private async layersFor(modules: readonly PlannedModule[], tenantEntries: readonly LayerEntry[]): Promise<Layer[]> {
    const moduleLayers = await Promise.all(modules.map((m) => this.deps.modules.layer(m)));
    return [
      { id: 'platform', kind: 'platform', entries: [] },
      ...moduleLayers,
      { id: TENANT_LAYER, kind: 'tenant', entries: [...tenantEntries] },
    ];
  }

  private async build(
    requested: readonly string[],
    tenantEntries: readonly LayerEntry[],
    changedIds: ReadonlySet<string>,
  ): Promise<Candidate> {
    const modules = await this.deps.modules.plan(requested);
    const layers = await this.layersFor(modules, tenantEntries);
    const resolution = resolveLayers(layers);
    return {
      requested,
      modules,
      tenantEntries,
      components: resolution.components,
      issues: resolutionIssues(resolution.issues, TENANT_LAYER, changedIds),
    };
  }

  /** Three-way merge of the tenant's customizations for a module upgrade. */
  private async upgradeTenant(
    current: WorkspaceMetadata,
    requested: readonly string[],
    tenantEntries: readonly LayerEntry[],
    upgrade: { key: string; version: string; resolutions: Readonly<Record<string, 'keepTenant' | 'takeModule'>> },
  ): Promise<{ tenantEntries: LayerEntry[]; issues: Issue[] }> {
    const before = await this.deps.modules.plan(current.requested);
    const after = await this.deps.modules.plan(requested);
    const oldModule = before.find((m) => m.key === upgrade.key);
    const newModule = after.find((m) => m.key === upgrade.key);
    if (!oldModule || !newModule) throw new Error(`${upgrade.key} is not part of the workspace`);
    const idx = after.findIndex((m) => m.key === upgrade.key);
    const below = [
      { id: 'platform', kind: 'platform' as const, entries: [] },
      ...(await Promise.all(after.slice(0, idx).map((m) => this.deps.modules.layer(m)))),
    ];
    const above = await Promise.all(after.slice(idx + 1).map((m) => this.deps.modules.layer(m)));
    const result = mergeUpgrade({
      below,
      oldLayer: await this.deps.modules.layer(oldModule),
      newLayer: await this.deps.modules.layer(newModule),
      above,
      tenant: { id: TENANT_LAYER, kind: 'tenant', entries: [...tenantEntries] },
      resolutions: upgrade.resolutions,
    });
    const issues: Issue[] = result.conflicts.map((c) => ({
      severity: 'error',
      code: 'UPGRADE_CONFLICT',
      componentId: c.componentId,
      conflictKey: conflictKey(c.componentId, c.prop),
      message: `${c.componentId}: "${c.prop}" changed in the new version and was customized; choose keepTenant or takeModule`,
    }));
    for (const n of result.notices) {
      issues.push({
        severity: 'info',
        code: 'UPGRADE_NOTICE',
        componentId: n.componentId,
        message: `${n.componentId}${n.prop ? `#${n.prop}` : ''}: ${n.kind}`,
      });
    }
    return { tenantEntries: result.tenantEntries, issues };
  }

  private async report(
    current: WorkspaceMetadata,
    candidate: Candidate,
    changedIds: ReadonlySet<string>,
    modulesChanged = false,
  ): Promise<ChangeReport> {
    const before = await this.build(current.requested, current.tenantEntries, new Set()).catch(() => undefined);
    const beforeComponents = before?.components ?? new Map<string, ResolvedComponent>();
    const diff = diffComponents(beforeComponents, candidate.components);
    const issues: Issue[] = [
      ...candidate.issues,
      ...propsIssues(candidate.components),
      ...referenceIssues(candidate.components),
      ...linkIssues(candidate.components),
      ...flowIssues(candidate.components),
      ...recordModelIssues(candidate.components),
      ...sampleIssues(candidate.components),
      ...documentIssues(candidate.components),
      ...circleIssues(candidate.components),
    ];
    const models: ModelCheck[] = [];
    const changed = new Set([...changedIds, ...diff.map((d) => d.componentId)]);
    const events = (await this.deps.modules.events?.(candidate.modules)) ?? { publishes: [], subscribes: [] };
    for (const sub of events.subscribes) {
      if (!events.publishes.some((e) => `${e.type}@${String(e.version)}` === sub.event))
        issues.push({
          severity: 'error',
          code: 'MODULE_NOT_AVAILABLE',
          message: `${sub.module} listens to ${sub.event}, which no installed module publishes`,
        });
    }
    for (const c of candidate.components.values()) {
      if (c.type === 'workflow' && (modulesChanged || changed.has(c.id) || diff.length > 0))
        issues.push(...workflowIssues(this.deps.engine, candidate.components, c, events.publishes));
      if (c.type === 'report' && (modulesChanged || changed.has(c.id) || diff.length > 0))
        issues.push(...reportFormulaIssues(this.deps.engine, candidate.components, c));
      if (c.type !== 'model') continue;
      if (!modulesChanged && !changed.has(c.id)) continue;
      models.push(this.checkModel(c, issues));
    }
    if (this.deps.storage) {
      for (const reason of await this.deps.storage.check(current.tenantId, candidate.components)) {
        issues.push({ severity: 'error', code: 'STORAGE_BLOCKED', message: reason });
      }
    }
    const destructive = destructiveChanges(diff);
    for (const id of destructive) {
      issues.push({
        severity: 'warning',
        code: 'DESTRUCTIVE',
        componentId: id,
        message: `${id} will be removed together with its stored data`,
      });
    }
    return { ok: !issues.some((i) => i.severity === 'error'), issues, diff, models, destructive };
  }

  private checkModel(c: ResolvedComponent, issues: Issue[]): ModelCheck {
    const props = modelPropsSchema.safeParse(c.props);
    if (!props.success) return { componentId: c.id, valid: false, examples: 0, examplesPassed: 0 };
    const definition: ModelDefinition = {
      ...(props.data.outputs ? { outputs: props.data.outputs } : {}),
      elements: props.data.elements as unknown as ModelElement[],
    };
    const checked = this.deps.engine.check(definition);
    if (!checked.valid) {
      for (const d of checked.diagnostics) {
        issues.push({
          severity: 'error',
          code: 'MODEL_INVALID',
          componentId: c.id,
          message: `${c.id}: ${d.element !== undefined ? `${d.element}: ` : ''}${d.message}`,
          ...(d.element !== undefined ? { element: d.element } : {}),
          ...(d.span !== undefined ? { span: d.span } : {}),
        });
      }
      return { componentId: c.id, valid: false, examples: 0, examplesPassed: 0 };
    }
    try {
      const run = this.deps.engine.test(definition);
      for (const r of run.results) {
        if (r.passed) continue;
        const why =
          r.error?.message ??
          (r.differences ?? [])
            .map((d) => `${d.output}: expected ${stableStringify(d.expected)}, got ${stableStringify(d.actual)}`)
            .join('; ');
        issues.push({
          severity: 'error',
          code: 'MODEL_EXAMPLE_FAILED',
          componentId: c.id,
          element: r.name,
          message: `${c.id}: example "${r.name}" failed: ${why}`,
        });
      }
      return { componentId: c.id, valid: true, examples: run.results.length, examplesPassed: run.results.filter((r) => r.passed).length };
    } catch (e) {
      issues.push({
        severity: 'error',
        code: 'MODEL_INVALID',
        componentId: c.id,
        message: `${c.id}: ${e instanceof EngineError ? e.message : String(e)}`,
      });
      return { componentId: c.id, valid: false, examples: 0, examplesPassed: 0 };
    }
  }
}
