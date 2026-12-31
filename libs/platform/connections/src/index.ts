/**
 * Public API of @ew/platform/connections: workspace connections to outside systems (web APIs and
 * SMTP), secrets sealed at rest, and an outbound client that cannot reach internal addresses.
 */
export type { Connection } from './domain/connection';
export { checkConnectorDefinition } from './domain/connector-check';
export type { ImportResult } from './domain/openapi-import';
export { ConnectorStore, combinedConnectors, folderConnectors, loadConnectorDir } from './infrastructure/connector-store';
export type { PublishedConnector, PublishedConnectors } from './infrastructure/connector-store';
export { ConnectorEngine, ConnectorRuntime } from './infrastructure/connector-runtime';
export type { OAuthApp, TrialRun, TrialSettings } from './infrastructure/connector-runtime';
export { isForbiddenAddress } from './domain/network-policy';
export { safeRequest } from './infrastructure/safe-http';
export type { NetworkOptions } from './infrastructure/safe-http';
export { Connections } from './infrastructure/connections';
export type { HttpCall } from './infrastructure/connections';
export { CONNECTIONS_MIGRATIONS } from './infrastructure/connections-migrations';
export { importApiDescription } from './infrastructure/openapi-source';
