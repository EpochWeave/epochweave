/**
 * Public API of @ew/runtime/module-host: loads each workspace's installed modules at runtime from
 * the module registry, validates them, stacks their metadata layers and runs their services.
 */
export type { ModuleContext, ModelsPort, ModelHandle } from './application/context';
export { inForceOn, latestInForce } from './domain/effective';
export { createModuleContext } from './application/context-factory';
export type { ModulePackage, LoadedModule, ModuleSource } from './application/module-source';
export { installWorkspace } from './application/workspace';
export type { WorkspaceRuntime, WorkspaceParams } from './application/workspace';
export { planInstall, InstallPlanError } from './domain/install-plan';
export type { InstallPlan } from './domain/install-plan';
export { validateModule, moduleNamespace, ModuleValidationError } from './domain/validate-module';
export { satisfies } from './domain/semver';
export { DirectoryModuleSource, MemoryModuleSource } from './infrastructure/directory-source';
export { createNodeModuleContext, installNodeWorkspace } from './infrastructure/node-context';
export { registryModuleLayers } from './infrastructure/registry-module-layers';
export {
  PACKAGE_FORMAT,
  SIGNER_ROLES,
  MAX_PACKAGE_BYTES,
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
export type { PackageContents, PackageSignature, SignedPackage, SignerRole, Verification } from './infrastructure/packages';
export {
  CONNECTOR_PACKAGE_FORMAT,
  MAX_CONNECTOR_PACKAGE_BYTES,
  packConnector,
  parseConnectorPackage,
} from './infrastructure/connector-packages';
export type { ConnectorPackageContents, SignedConnectorPackage } from './infrastructure/connector-packages';
export {
  INTERFACE_PACKAGE_FORMAT,
  MAX_INTERFACE_PACKAGE_BYTES,
  packInterface,
  parseInterfacePackage,
} from './infrastructure/interface-packages';
export type { InterfacePackageContents, SignedInterfacePackage } from './infrastructure/interface-packages';
export { modulePermissions } from './domain/permissions';
export type { ModulePermissions } from './domain/permissions';
