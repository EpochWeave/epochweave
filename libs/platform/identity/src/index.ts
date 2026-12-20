/**
 * Public API of @ew/platform/identity: accounts, workspaces, memberships and roles, invitations,
 * sessions. Passwords are Argon2id hashes; tokens are random and stored only as hashes.
 */
export { IdentityService } from './infrastructure/identity-service';
export type { User, Session, Membership } from './infrastructure/identity-service';
export { ROLES, normalizeEmail, checkPassword, canManageMembers } from './domain/policy';
export type { Role } from './domain/policy';
export { IDENTITY_MIGRATIONS } from './infrastructure/identity-migrations';
