import type { Layer, LayerEntry } from '@ew/shared/contracts';
import { layerOf } from '@ew/shared/contracts';
import type { ExpressionBackend } from '@ew/runtime/rules';
import { planInstall, type InstallPlan } from '../domain/install-plan';
import { validateModule, ModuleValidationError } from '../domain/validate-module';
import { createModuleContext } from './context-factory';
import type { KernelPort, ModuleContext } from './context';
import type { LoadedModule, ModuleSource } from './module-source';

export interface WorkspaceRuntime {
  readonly tenantId: string;
  readonly plan: InstallPlan;
  /** The layer stack: platform, then modules in dependency order, then the tenant's own layer. */
  readonly layers: readonly Layer[];
  readonly context: ModuleContext;
  /** A module's server services. Typed by the module's contract package (e.g. @ew/contracts/payroll). */
  service<T>(moduleKey: string): T;
  installed(): readonly LoadedModule[];
}

export interface WorkspaceParams {
  tenantId: string;
  source: ModuleSource;
  /** Module keys the workspace installs, optionally with a range: "payroll", "payroll@^1.0.0". */
  modules: readonly string[];
  /** The tenant's own metadata: custom objects, fields and rules, and patches to module components. */
  tenantEntries?: readonly LayerEntry[];
  platformEntries?: readonly LayerEntry[];
  kernel: KernelPort;
  expressions: ExpressionBackend;
}

/**
 * Install modules into a workspace the way the platform does: plan versions from the registry,
 * load and validate each package, stack their metadata layers, build the module context, then
 * start each module's server services. Module tests use this same path (via @ew/sdk/testing).
 */
export async function installWorkspace(params: WorkspaceParams): Promise<WorkspaceRuntime> {
  const plan = planInstall(params.modules, await params.source.available());
  const loaded: LoadedModule[] = [];
  for (const m of plan.modules) {
    const pkg = await params.source.load(m.key, m.version);
    const { manifest, layer } = validateModule({ manifest: pkg.manifest, layer: pkg.layer, hasServer: pkg.server !== undefined });
    if (manifest.key !== m.key || manifest.version !== m.version) {
      throw new ModuleValidationError(`Registry served ${manifest.key}@${manifest.version} for ${m.key}@${m.version}`);
    }
    loaded.push({ manifest, layer, server: pkg.server });
  }
  const layers: Layer[] = [
    { id: 'platform', kind: 'platform', entries: [...(params.platformEntries ?? [])] },
    ...loaded.map((m) => layerOf(m.manifest, m.layer)),
    { id: 'tenant', kind: 'tenant', entries: [...(params.tenantEntries ?? [])] },
  ];
  const context = createModuleContext({ tenantId: params.tenantId, layers, kernel: params.kernel, expressions: params.expressions });
  const services = new Map<string, unknown>();
  for (const m of loaded) {
    if (m.server) services.set(m.manifest.key, m.server(context));
  }
  return {
    tenantId: params.tenantId,
    plan,
    layers,
    context,
    service<T>(moduleKey: string): T {
      if (!services.has(moduleKey)) throw new Error(`Module "${moduleKey}" is not installed or has no server services`);
      return services.get(moduleKey) as T;
    },
    installed: () => loaded,
  };
}
