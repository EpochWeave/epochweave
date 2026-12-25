import type { AccessControl } from '@ew/platform/authz';
import type { ChangePipeline } from '@ew/platform/change-pipeline';
import type { IdentityService } from '@ew/platform/identity';

/** The narrow slices of platform services the commands use, so tests can stand in for them. */
export type MetadataPipeline = Pick<ChangePipeline, 'check' | 'apply' | 'history' | 'rollback' | 'resolved' | 'preview'>;
export type RoleStore = Pick<AccessControl, 'roles' | 'defineRole' | 'removeRole' | 'settle'>;
export type MemberDirectory = Pick<IdentityService, 'members' | 'invite' | 'setRole'>;
export type AgentDirectory = Pick<IdentityService, 'createAgent' | 'agents' | 'revokeAgent'>;
