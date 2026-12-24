/**
 * Public API of @ew/platform/connections: workspace connections to outside systems (web APIs and
 * SMTP), secrets sealed at rest, and an outbound client that cannot reach internal addresses.
 */
export { connectionInputSchema, connectionKeySchema, httpConfigSchema, smtpConfigSchema } from './domain/connection';
export type { Connection, ConnectionInput, HttpConfig, SmtpConfig } from './domain/connection';
export { isForbiddenAddress } from './domain/network-policy';
export { safeRequest, vetHost, vetAddresses } from './infrastructure/safe-http';
export type { NetworkOptions, SafeRequest, SafeResponse } from './infrastructure/safe-http';
export { Connections, stableKey } from './infrastructure/connections';
export type { HttpCall, HttpResult, EmailMessage } from './infrastructure/connections';
export { CONNECTIONS_MIGRATIONS } from './infrastructure/connections-migrations';
