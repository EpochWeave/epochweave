/**
 * Public API of @ew/platform/staff (ADR 0031): staff accounts for the operator console, sign-in
 * with a required authenticator code, short sessions, roles, the append-only hash-chained action
 * log, and support access the workspace's owners approve.
 */
export { STAFF_ROLES, CAPABILITIES, can, requireCapability, checkReason } from './domain/roles';
export type { Capability } from './domain/roles';
export { StaffService } from './infrastructure/staff-service';
export type { StaffActor } from './infrastructure/staff-service';
export { StaffLog } from './infrastructure/staff-log';
export type { LogEntry } from './infrastructure/staff-log';
export { SupportGrants, GRANT_HOURS } from './infrastructure/support-grants';
export type { SupportGrant } from './infrastructure/support-grants';
export { STAFF_MIGRATIONS } from './infrastructure/staff-migrations';
