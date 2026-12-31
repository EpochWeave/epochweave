/**
 * Public API of @ew/platform/commands: the typed command layer shared by UI, API, MCP and AI
 * agents, with the same validation, access checks and audit for all of them.
 */
export { defineCommand } from './domain/command';
export type { AnyCommand, CommandAccess, CommandContext } from './domain/command';
export { CommandBus, CommandRegistry, offeredTo, parityIssues } from './application/command-bus';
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
  notificationCommands,
  dashboardCommands,
  sampleDataCommands,
  calculationCommands,
  capacityCommands,
  documentCommands,
  fileCommands,
} from './application/commands';
export type {
  RecordStore,
  RecordRulesPort,
  ChangedRecord,
  SavedRecord,
  MetadataPipeline,
  RoleStore,
  SetupStep,
  ReportDeps,
  SampleAction,
  SampleDataPort,
  SampleDataPreview,
  SampleDataStatus,
} from './application/commands';
export { runReport, previousPeriod, comparisonPeriod, bucketLabel, dec } from './application/report-runner';
export { importRow, importDate, importNumber } from './application/import-values';
export type { ReportResult, ReportData, GroupsResult, StatementResult, RecordsResult } from './application/report-runner';
export { sandboxCommands } from './application/sandbox-commands';
export type { SandboxPort, SandboxSummary } from './application/sandbox-commands';
export { supportCommands } from './application/support-commands';
export { lifecycleCommands } from './application/lifecycle-commands';
