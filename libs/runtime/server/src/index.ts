/**
 * Public API of @ew/runtime/server: the platform wired once for the API and the worker.
 */
export { createPlatform } from './platform';
export { connectorOauthApps } from './composition/connector-apps';
export { fileStorage } from './composition/file-storage';
export { exportFiles } from './operations/file-export';
export { seedConnectorLibrary } from './registry/connector-library';
export { ALL_MIGRATIONS } from './composition/migrations';
export type { Platform, PlatformParams, PlatformServices, WorkspaceView } from './platform';
export { smtpMailer, logMailer, passwordResetMail } from './mailer';
export type { Mailer, AccountMail } from './mailer';
export { ModuleRegistry } from './registry/registry';
export type { Listing, PublisherInfo, VersionInfo, VersionStatus, VersionDiff, DiffEntry } from './registry/registry';
export { OperatorConsole } from './console/console';
export type { ClientSummary, ClientNote, WorkspaceSetup, NamedLogEntry, QueueItem } from './console/console';
export { PLATFORM_SWITCHES, isSwitchKey } from './operations/switches';
export type { SwitchKey, SwitchState } from './operations/switches';
export type { Announcement, AnnouncementRecord, AnnouncementInput } from './operations/announcements';
export type { PlatformHealth } from './operations/health';
export type { DeletionStatus } from './operations/lifecycle';
export type { RecalculationStatus } from './operations/recalculations';
export type { AccountSummary, AccountDetail } from './console/accounts';
export type { ConnectorListing, ConnectorTest, ConnectorVersionInfo, ConnectorVersionStatus } from './registry/connector-registry';
