/**
 * Public API of @ew/platform/staff (ADR 0031): staff accounts for the operator console, sign-in
 * with a required authenticator code, short sessions, roles, the append-only hash-chained action
 * log, and support access the workspace's owners approve.
 */
export { STAFF_ROLES, CAPABILITIES, can, requireCapability, parseRoles, checkReason, chainHash, GENESIS } from './domain/roles';
export type { StaffRole, Capability, LogContent } from './domain/roles';
export { StaffService, STAFF_LIMITS, STAFF_TOKEN_PREFIX } from './infrastructure/staff-service';
export type { StaffMember, StaffSession, StaffActor, Sealer } from './infrastructure/staff-service';
export { StaffLog } from './infrastructure/staff-log';
export type { LogEntry, LogInput, LogFilter } from './infrastructure/staff-log';
export { SupportGrants, GRANT_HOURS, REQUEST_DAYS } from './infrastructure/support-grants';
export type { SupportGrant, GrantStatus, WorkspaceLogEntry } from './infrastructure/support-grants';
export { STAFF_MIGRATIONS } from './infrastructure/staff-migrations';
