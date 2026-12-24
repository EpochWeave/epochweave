/**
 * Public API of @ew/platform/authz: roles as workspace data, record sharing, and permission
 * checks on OpenFGA. Agents get the intersection of their own role and their user's access.
 */
export {
  CAPABILITIES,
  RECORD_ACTIONS,
  OWNER_ROLE,
  STARTER_ROLES,
  grantsSchema,
  roleInputSchema,
  roleKeySchema,
  objectGrantSchema,
} from './domain/grants';
export type { Capability, RecordAction, Grants, ObjectGrant, Role, RoleInput } from './domain/grants';
export { AUTHZ_MODEL } from './domain/fga-model';
export { ids as authzIds, grantTuples, diffTuples, assignmentTuple } from './domain/relationships';
export type { Tuple } from './domain/relationships';
export type { RelationshipStore, CheckRequest } from './application/ports';
export { OpenFgaStore } from './infrastructure/openfga-store';
export { AccessControl, Access, recordOwner } from './infrastructure/access-control';
export type { RecordRef, ShareTarget, ShareLevel, ReadScope, FlushResult } from './infrastructure/access-control';
export { AUTHZ_MIGRATIONS } from './infrastructure/authz-migrations';
