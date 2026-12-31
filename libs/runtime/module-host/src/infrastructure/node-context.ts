import type { LayerEntry } from '@ew/shared/contracts';
import { createNodeEngine } from '@ew/kernel';
import { installWorkspace, type WorkspaceRuntime } from '../application/workspace';
import type { ModuleSource } from '../application/module-source';

/** Install a workspace's modules on the server. */
export async function installNodeWorkspace(params: {
  tenantId: string;
  source: ModuleSource;
  modules: readonly string[];
  tenantEntries?: readonly LayerEntry[];
}): Promise<WorkspaceRuntime> {
  return installWorkspace({ ...params, engine: await createNodeEngine() });
}
