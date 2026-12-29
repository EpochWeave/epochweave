/**
 * Public API of @ew/platform/commands: the typed command layer shared by UI, API, MCP and AI
 * agents, with the same validation, access checks and audit for all of them.
 */
export { defineCommand } from './domain/command';
export type { AnyCommand, CommandAccess, CommandContext, CommandDefinition, CommandRequirement } from './domain/command';
export { CommandBus, CommandRegistry, parityIssues } from './application/command-bus';
export type { CommandAudit } from './application/command-bus';
export {
  recordCommands,
  type RecordCommandDeps,
  bulkCommands,
  metadataCommands,
  moduleCommands,
  reportCommands,
  roleCommands,
  memberCommands,
  agentCommands,
  workflowCommands,
  workspaceCommands,
  settingsCommands,
  ratesCommands,
  connectionCommands,
  connectorCommands,
  interfaceCommands,
  workflowBuilderCommands,
  viewCommands,
  layoutCommands,
  aiCommands,
  setupCommands,
  SETUP_STEPS,
  SETUP_ITEMS,
  moduleContents,
  notificationCommands,
  dashboardCommands,
  sampleDataCommands,
  calculationCommands,
  capacityCommands,
  documentCommands,
  fileCommands,
  pinBlock,
  removeBlock,
} from './application/commands';
export type {
  RecordStore,
  RecordRulesPort,
  RecordFilesPort,
  SavedRecord,
  StatusMove,
  MetadataPipeline,
  ModuleCatalog,
  RoleStore,
  MemberDirectory,
  AgentDirectory,
  WorkflowsPort,
  WorkspaceSettingsPort,
  UserPreferencesPort,
  RatesPort,
  ConnectionsPort,
  ConnectorsPort,
  InterfacesPort,
  PersonalViewsPort,
  AiSettingsPort,
  SetupPort,
  SetupFacts,
  SetupStep,
  SetupItem,
  ModuleContents,
  NotificationsPort,
  PersonalDashboardsPort,
  ReportDeps,
  SampleAction,
  SampleDataPort,
  SampleDataPreview,
  SampleDataStatus,
} from './application/commands';
export { runReport, previousPeriod, comparisonPeriod, bucketLabel, dec } from './application/report-runner';
export { importRow, importDate, importNumber } from './application/import-values';
export type { DateFormat, ImportOptions } from './application/import-values';
export type {
  ReportResult,
  ReportRow,
  ReportLine,
  ReportPeriod,
  ReportData,
  DatasetResult,
  GroupsResult,
  GroupsRow,
  StatementResult,
  RecordsResult,
  CompareWith,
} from './application/report-runner';
export { sandboxCommands } from './application/sandbox-commands';
export type { SandboxPort, SandboxSummary } from './application/sandbox-commands';
export { supportCommands } from './application/support-commands';
export type { SupportPort, SupportRequestInfo, SupportActivity } from './application/support-commands';
export { lifecycleCommands } from './application/lifecycle-commands';
export type { LifecyclePort, DeletionInfo } from './application/lifecycle-commands';

export { PublicPages } from './application/public-pages';
export type { PublicPageStore, PublishedPage } from './application/public-pages';
