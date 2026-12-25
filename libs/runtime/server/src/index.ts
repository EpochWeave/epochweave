/**
 * Public API of @ew/runtime/server: the platform wired once for the API and the worker.
 */
export { createPlatform } from './platform';
export { ALL_MIGRATIONS } from './composition/migrations';
export type { Platform, PlatformParams, PlatformServices, WorkspaceView } from './platform';
export { smtpMailer, logMailer } from './mailer';
export type { Mailer, AccountMail } from './mailer';
export { ModuleRegistry } from './registry/registry';
export type { Listing, PublisherInfo, VersionInfo, VersionStatus, VersionDiff, DiffEntry } from './registry/registry';
export { OperatorConsole } from './console/console';
export type { ClientSummary, ClientNote, WorkspaceSetup, NamedLogEntry, QueueItem } from './console/console';
