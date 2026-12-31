/**
 * Public API of @ew/runtime/module-host: loads each workspace's installed modules at runtime from
 * the module registry, validates them, stacks their metadata layers and runs their services.
 */
export type { ModuleContext, ModelsPort, ModelHandle } from './application/context';
export type { ModulePackage, ModuleSource } from './application/module-source';
export type { WorkspaceRuntime } from './application/workspace';
export { validateModule, moduleNamespace, ModuleValidationError } from './domain/validate-module';
export { DirectoryModuleSource, MemoryModuleSource } from './infrastructure/directory-source';
export { installNodeWorkspace } from './infrastructure/node-context';
export { registryModuleLayers } from './infrastructure/registry-module-layers';
export {
  digestOf,
  keyIdOf,
  generateSigningKey,
  publicKeyOf,
  packModule,
  signPackage,
  parsePackage,
  verifyPackage,
  packageModule,
  SignedPackageSource,
  CombinedModuleSource,
} from './infrastructure/packages';
export type { SignedPackage } from './infrastructure/packages';
export { packConnector, parseConnectorPackage } from './infrastructure/connector-packages';
export type { SignedConnectorPackage } from './infrastructure/connector-packages';
export { MAX_INTERFACE_PACKAGE_BYTES, packInterface, parseInterfacePackage } from './infrastructure/interface-packages';
export type { SignedInterfacePackage } from './infrastructure/interface-packages';
export { modulePermissions } from './domain/permissions';
export type { ModulePermissions } from './domain/permissions';
