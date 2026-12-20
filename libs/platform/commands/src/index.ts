/**
 * Public API of @ew/platform/commands: the typed command layer shared by UI, API, MCP and AI
 * agents, with the same validation, permissions and audit for all of them.
 */
export { defineCommand, effectivePermissions, PERMISSIONS, ROLE_PERMISSIONS } from './domain/command';
export type { AnyCommand, CommandContext, CommandDefinition, Permission } from './domain/command';
export { CommandBus, CommandRegistry, parityIssues } from './application/command-bus';
export type { CommandAudit } from './application/command-bus';
export { recordCommands, metadataCommands } from './application/platform-commands';
export type { RecordStore, MetadataPipeline } from './application/platform-commands';
