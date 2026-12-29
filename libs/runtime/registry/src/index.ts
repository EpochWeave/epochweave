/**
 * Public API of @ew/runtime/registry: marketplace modules (ADR 0030), connectors (ADR 0039) and
 * interfaces (ADR 0051) on offer, with their versions, review and signing.
 */
export { ModuleRegistry } from './infrastructure/module-registry';
export type { PublisherInfo, VersionDiff, VersionInfo, VersionStatus } from './infrastructure/module-registry';
export { ConnectorRegistry } from './infrastructure/connector-registry';
export type { ConnectorListing, ConnectorVersionInfo, ConnectorVersionStatus } from './infrastructure/connector-registry';
export { readConnectorLibrary, seedConnectorLibrary } from './infrastructure/connector-library';
export { InterfaceRegistry } from './infrastructure/interface-registry';
export type { InterfaceVersionInfo, InterfaceVersionStatus, PublishedInterface } from './infrastructure/interface-registry';
export { REGISTRY_MIGRATIONS } from './infrastructure/migrations';
