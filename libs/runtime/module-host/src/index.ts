/**
 * Public API of @ew/runtime/module-host: loads each workspace's installed modules at runtime from
 * the module registry, validates them, stacks their metadata layers and runs their services.
 */
export type { ModuleContext, KernelPort, RulesPort, RuleHandle } from './application/context';
export { createModuleContext } from './application/context-factory';
export type { ModulePackage, LoadedModule, ModuleSource } from './application/module-source';
export { installWorkspace } from './application/workspace';
export type { WorkspaceRuntime, WorkspaceParams } from './application/workspace';
export { planInstall, InstallPlanError } from './domain/install-plan';
export type { InstallPlan } from './domain/install-plan';
export { validateModule, moduleNamespace, ModuleValidationError } from './domain/validate-module';
export { parseVersion, compareVersions, satisfies } from './domain/semver';
export { DirectoryModuleSource, MemoryModuleSource } from './infrastructure/directory-source';
export { createNodeModuleContext, installNodeWorkspace } from './infrastructure/node-context';
