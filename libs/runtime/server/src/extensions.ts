import { z } from 'zod';
import type { Engine, ModelDefinition, ModelElement, ValueJson } from '@ew/kernel';
import type { CommandContext } from '@ew/platform/commands';
import type { ResolvedComponent } from '@ew/platform/layering';
import type { ModuleSource } from '@ew/runtime/module-host';
import type { PluginHost } from '@ew/runtime/wasm-host';
import { modelPropsSchema, type Actor, type ExtensionPoint, type ModuleManifest } from '@ew/shared/contracts';
import { DomainError, type Clock } from '@ew/shared/utils';

/** One extension of an installed module, as a workspace sees it. */
export interface InstalledExtension {
  readonly module: string;
  readonly version: string;
  readonly id: string;
  readonly point: ExtensionPoint;
  readonly export: string;
  readonly object?: string;
  readonly reads: readonly string[];
  readonly network: boolean;
  readonly file: string;
  readonly sha256: string;
  readonly memoryMb: number;
  readonly timeoutMs: number;
}

export function extensionsOf(manifests: readonly ModuleManifest[]): InstalledExtension[] {
  return manifests.flatMap((m) =>
    (m.extensions?.points ?? []).map((p) => ({
      module: m.key,
      version: m.version,
      id: p.id,
      point: p.point,
      export: p.export,
      ...(p.object !== undefined ? { object: p.object } : {}),
      reads: p.reads,
      network: p.network,
      file: m.extensions?.file ?? '',
      sha256: m.extensions?.sha256 ?? '',
      memoryMb: m.extensions?.limits.memoryMb ?? 16,
      timeoutMs: m.extensions?.limits.timeoutMs ?? 1000,
    })),
  );
}

/** What each extension point must return. Anything else is the plugin's error. */
const prepareOutput = z.object({ values: z.record(z.string(), z.unknown()) }).strict();
const validateOutput = z
  .object({ errors: z.array(z.object({ field: z.string().optional(), message: z.string().min(1).max(500) }).strict()).max(100) })
  .strict();

export interface ExtensionDeps {
  readonly host: PluginHost;
  readonly source: ModuleSource;
  readonly workspace: (
    tenantId: string,
  ) => Promise<{ extensions: readonly InstalledExtension[]; components: ReadonlyMap<string, ResolvedComponent> }>;
  readonly execute: (ctx: CommandContext, command: string, input: unknown) => Promise<unknown>;
  readonly access: (tenantId: string, actor: Actor) => CommandContext['access'];
  readonly engine: Engine;
  readonly clock: Clock;
  readonly log?: (entry: { tenantId: string; module: string; extension: string; level: string; message: string }) => void;
  /** Web API calls for extensions that declared network access. */
  readonly http?: (
    tenantId: string,
    connection: string,
    call: { method: string; path: string; query?: unknown; headers?: unknown; body?: unknown },
  ) => Promise<unknown>;
}

/**
 * Runs the extensions of a workspace's installed modules at their extension points, in the
 * sandbox, with host functions scoped to the caller: plugins read records with the caller's access
 * and only the objects they declared; they evaluate the workspace's models; they write nothing.
 */
export class ExtensionRunner {
  constructor(private readonly deps: ExtensionDeps) {}

  /** Host services for the plugin host (wired once). */
  static services(get: () => ExtensionDeps): import('@ew/runtime/wasm-host').HostServices {
    return {
      log: (scope, level, message) => {
        get().log?.({ tenantId: scope.tenantId, module: scope.module, extension: scope.extension, level, message });
      },
      evaluateModel: async (scope, r) => {
        const d = get();
        const c = (await d.workspace(scope.tenantId)).components.get(r.model);
        const props = c?.type === 'model' ? modelPropsSchema.safeParse(c.props) : undefined;
        if (!props?.success) throw new Error(`no model ${r.model}`);
        const definition: ModelDefinition = {
          ...(props.data.outputs ? { outputs: props.data.outputs } : {}),
          elements: props.data.elements as unknown as ModelElement[],
        };
        return d.engine.evaluate(definition, (r.input ?? {}) as Record<string, ValueJson>, {
          asOf: d.clock.now().toISOString().slice(0, 10),
        }).outputs;
      },
      http: (scope, r) => {
        const d = get();
        if (!d.http) throw new Error('web API connections are not set up on this server');
        return d.http(scope.tenantId, r.connection, r);
      },
      readRecords: (scope, r) => {
        const d = get();
        const actor = scope.actor as Actor;
        return d.execute({ tenantId: scope.tenantId, actor, access: d.access(scope.tenantId, actor) }, 'records.list', {
          object: r.object,
          ...(r.filter !== undefined ? { filter: r.filter } : {}),
          limit: r.limit ?? 50,
        });
      },
    };
  }

  private call(ctx: CommandContext, x: InstalledExtension, input: unknown): Promise<unknown> {
    return this.deps.host.call(
      {
        // One instance per workspace and module version: no plugin state crosses workspaces.
        cacheKey: `${ctx.tenantId}:${x.module}@${x.version}`,
        sha256: x.sha256,
        memoryMb: x.memoryMb,
        timeoutMs: x.timeoutMs,
        bytes: () => this.deps.source.readFile(x.module, x.version, x.file),
      },
      x.export,
      input,
      { tenantId: ctx.tenantId, actor: ctx.actor, module: x.module, extension: x.id, reads: x.reads, network: x.network },
    );
  }

  private async at(ctx: CommandContext, point: ExtensionPoint, object: string): Promise<InstalledExtension[]> {
    return (await this.deps.workspace(ctx.tenantId)).extensions.filter((x) => x.point === point && x.object === object);
  }

  /** record.prepare: values extensions set before a save, merged over the given ones. */
  async prepare(
    ctx: CommandContext,
    object: string,
    action: 'create' | 'update',
    values: Record<string, unknown>,
    before?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    let out = { ...values };
    for (const x of await this.at(ctx, 'record.prepare', object)) {
      const r = prepareOutput.safeParse(await this.call(ctx, x, { object, action, values: out, ...(before ? { before } : {}) }));
      if (!r.success) throw new DomainError('EXTENSION_FAILED', `${x.module}.${x.id} returned something other than { values }`);
      out = { ...out, ...r.data.values };
    }
    return out;
  }

  /** record.validate: every error of every extension, or nothing. */
  async validate(
    ctx: CommandContext,
    object: string,
    action: 'create' | 'update',
    values: Record<string, unknown>,
    before?: Record<string, unknown>,
  ): Promise<void> {
    const failures: { extension: string; field?: string; message: string }[] = [];
    for (const x of await this.at(ctx, 'record.validate', object)) {
      const r = validateOutput.safeParse(await this.call(ctx, x, { object, action, values, ...(before ? { before } : {}) }));
      if (!r.success) throw new DomainError('EXTENSION_FAILED', `${x.module}.${x.id} returned something other than { errors }`);
      failures.push(...r.data.errors.map((e) => ({ extension: `${x.module}.${x.id}`, ...e })));
    }
    if (failures.length > 0) throw new DomainError('VALIDATION_FAILED', failures.map((f) => f.message).join('; '), { failures });
  }

  /** workflow.step: run "<module>.<id>" with the step's input. */
  async step(ctx: CommandContext, ref: string, input: unknown): Promise<unknown> {
    const x = (await this.deps.workspace(ctx.tenantId)).extensions.find(
      (e) => e.point === 'workflow.step' && `${e.module}.${e.id}` === ref,
    );
    if (!x) throw new DomainError('NOT_FOUND', `No installed module provides the workflow step ${ref}`);
    return this.call(ctx, x, input);
  }
}
