/**
 * Public API of @ew/platform/authz: roles as workspace data, record sharing, and permission
 * checks on OpenFGA. Agents get the intersection of their own role and their user's access.
 */
export { CAPABILITIES, OWNER_ROLE, grantsSchema, roleInputSchema, roleKeySchema } from './domain/grants';
export type { Capability, RecordAction } from './domain/grants';
export { ids as authzIds, grantTuples, diffTuples, assignmentTuple } from './domain/relationships';
export type { RelationshipStore } from './application/ports';
export { OpenFgaStore } from './infrastructure/openfga-store';
export { AccessControl, Access } from './infrastructure/access-control';
export type { RecordRef } from './infrastructure/access-control';
export { AUTHZ_MIGRATIONS } from './infrastructure/authz-migrations';
