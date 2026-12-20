import type { Layer, LayerEntry } from '@ew/shared/contracts';
import { createNodeEngine } from '@ew/kernel';
import { createModuleContext } from '../application/context-factory';
import type { ModuleContext } from '../application/context';
import { installWorkspace, type WorkspaceRuntime } from '../application/workspace';
import type { ModuleSource } from '../application/module-source';

/** Server-side module context with the logic engine (WebAssembly). */
export async function createNodeModuleContext(tenantId: string, layers: readonly Layer[]): Promise<ModuleContext> {
  return createModuleContext({ tenantId, layers, engine: await createNodeEngine() });
}

/** Install a workspace's modules on the server. */
export async function installNodeWorkspace(params: {
  tenantId: string;
  source: ModuleSource;
  modules: readonly string[];
  tenantEntries?: readonly LayerEntry[];
}): Promise<WorkspaceRuntime> {
  return installWorkspace({ ...params, engine: await createNodeEngine() });
}
