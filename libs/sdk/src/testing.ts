/**
 * @ew/sdk/testing: test a module the way it runs in production. The module is installed from the
 * development registry (modules/) by the real module host, with its dependencies, into a workspace
 * whose tenant layer you supply. Never import a module's source in its tests; install it.
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { LayerEntry } from '@ew/shared/contracts';
import { DirectoryModuleSource, installNodeWorkspace, type WorkspaceRuntime } from '@ew/runtime/module-host';

function findRepoRoot(from: string): string {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, 'nx.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`No workspace root (nx.json) above ${from}`);
    dir = parent;
  }
}

const sources = new Map<string, DirectoryModuleSource>();

export interface TestWorkspaceOptions {
  /** Module keys to install ("payroll-ke" pulls in "payroll"). */
  install: string[];
  /** The tenant's own layer: custom rules, fields, patches. */
  tenantEntries?: LayerEntry[];
  tenantId?: string;
  /** Registry directory; defaults to <repo>/modules. */
  registry?: string;
}

export async function createTestWorkspace(options: TestWorkspaceOptions): Promise<WorkspaceRuntime> {
  const registry = options.registry ?? join(findRepoRoot(process.cwd()), 'modules');
  let source = sources.get(registry);
  if (!source) {
    source = new DirectoryModuleSource(registry);
    sources.set(registry, source);
  }
  return installNodeWorkspace({
    tenantId: options.tenantId ?? '00000000-0000-7000-8000-000000000001',
    source,
    modules: options.install,
    ...(options.tenantEntries ? { tenantEntries: options.tenantEntries } : {}),
  });
}

export type { WorkspaceRuntime } from '@ew/runtime/module-host';
export { createScenario } from './scenario';
export type { Scenario, ScenarioOptions, ScenarioRecord, ScenarioRole, Refusal } from './scenario';
