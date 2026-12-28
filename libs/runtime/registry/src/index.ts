/**
 * Public API of @ew/runtime/registry: marketplace modules (ADR 0030) and connectors (ADR 0039) on
 * offer, with their versions, review and signing.
 */
export { ModuleRegistry } from './infrastructure/module-registry';
export type { PublisherInfo, VersionDiff, VersionInfo, VersionStatus } from './infrastructure/module-registry';
export { ConnectorRegistry } from './infrastructure/connector-registry';
export type { ConnectorListing, ConnectorVersionInfo, ConnectorVersionStatus } from './infrastructure/connector-registry';
export { readConnectorLibrary, seedConnectorLibrary } from './infrastructure/connector-library';
export { REGISTRY_MIGRATIONS } from './infrastructure/migrations';
