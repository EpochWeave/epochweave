import type { Layer, LayerEntry } from '@ew/shared/contracts';
import { createNodeKernel } from '@ew/kernel';
import { createNativeExpressionBackend } from '@ew/runtime/rules';
import { createModuleContext } from '../application/context-factory';
import type { ModuleContext } from '../application/context';
import { installWorkspace, type WorkspaceRuntime } from '../application/workspace';
import type { ModuleSource } from '../application/module-source';

/** Server-side module context: native kernel addon (or WASM fallback) and native ZEN expressions. */
export async function createNodeModuleContext(tenantId: string, layers: readonly Layer[]): Promise<ModuleContext> {
  const kernel = await createNodeKernel();
  return createModuleContext({ tenantId, layers, kernel, expressions: createNativeExpressionBackend() });
}

/** Install a workspace's modules on the server (native kernel and native ZEN expressions). */
export async function installNodeWorkspace(params: {
  tenantId: string;
  source: ModuleSource;
  modules: readonly string[];
  tenantEntries?: readonly LayerEntry[];
}): Promise<WorkspaceRuntime> {
  const kernel = await createNodeKernel();
  return installWorkspace({ ...params, kernel, expressions: createNativeExpressionBackend() });
}
