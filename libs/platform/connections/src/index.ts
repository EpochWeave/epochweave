/**
 * Public API of @ew/platform/connections: workspace connections to outside systems (web APIs and
 * SMTP), secrets sealed at rest, and an outbound client that cannot reach internal addresses.
 */
export { connectionInputSchema, connectionKeySchema, connectorConfigSchema, httpConfigSchema, smtpConfigSchema } from './domain/connection';
export type { Connection, ConnectionInput, ConnectorConfig, HttpConfig, SmtpConfig } from './domain/connection';
export { checkConnectorDefinition, OAUTH_APP_FIELDS } from './domain/connector-check';
export type { ConnectorIssue } from './domain/connector-check';
export { importOpenApi, ImportError } from './domain/openapi-import';
export type { ImportedOperation, ImportResult } from './domain/openapi-import';
export { ConnectorStore, combinedConnectors, folderConnectors, loadConnectorDir } from './infrastructure/connector-store';
export type {
  AvailableConnector,
  ConnectorLabel,
  ConnectorSource,
  PublishedConnector,
  PublishedConnectors,
} from './infrastructure/connector-store';
export { ConnectorEngine, ConnectorRuntime } from './infrastructure/connector-runtime';
export type {
  ActionRun,
  ConnectionAbilities,
  ConnectorRuntimeOptions,
  ConnectorSession,
  OAuthApp,
  StepPin,
  TokenStore,
  TrialRun,
  TrialSettings,
  TriggerItem,
} from './infrastructure/connector-runtime';
export { isForbiddenAddress } from './domain/network-policy';
export { safeRequest, vetHost, vetAddresses } from './infrastructure/safe-http';
export type { NetworkOptions, SafeRequest, SafeResponse } from './infrastructure/safe-http';
export { Connections, stableKey } from './infrastructure/connections';
export type { ConnectorTokens, EmailMessage, HttpCall, HttpResult, TokenInfo } from './infrastructure/connections';
export { CONNECTIONS_MIGRATIONS } from './infrastructure/connections-migrations';
export { importApiDescription } from './infrastructure/openapi-source';
