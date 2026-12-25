import { randomInt } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import type { Query, TableRow, TenantDatabase } from '@ew/platform/tenancy';
import { DomainError, type Clock } from '@ew/shared/utils';
import type { Role } from '../../domain/policy';

export interface User {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
}

export interface Session {
  readonly user: User;
  readonly sessionId: string;
  readonly expiresAt: string;
}

export interface Membership {
  readonly tenantId: string;
  readonly workspaceName: string;
  readonly role: Role;
}

export interface Agent {
  readonly id: string;
  readonly tenantId: string;
  /** The person the agent acts for. */
  readonly userId: string;
  readonly name: string;
  readonly role: Role;
  readonly createdAt: string;
  readonly expiresAt?: string;
  readonly lastUsedAt?: string;
}

/**
 * Called inside identity's own transactions, so whatever they write commits or rolls back with
 * the change. Access control uses them to create a workspace's roles and to follow memberships.
 */
export interface IdentityHooks {
  workspaceCreated?(q: Query, tenantId: string, ownerId: string): Promise<void>;
  membershipChanged?(q: Query, change: { tenantId: string; userId: string; from?: Role; to?: Role }): Promise<void>;
  agentChanged?(q: Query, change: { tenantId: string; agentId: string; from?: Role; to?: Role }): Promise<void>;
}

/** Seals two-factor secrets at rest. */
export interface Sealer {
  seal(plaintext: string, context: string): string;
  open(sealed: string, context: string): string;
}

/** What every part of identity works with. */
export interface IdentityContext {
  readonly db: TenantDatabase;
  readonly clock: Clock;
  readonly hooks: IdentityHooks;
  readonly secrets: Sealer | undefined;
}

/** Agent tokens start with this, so a token's kind is clear without a lookup. */
export const AGENT_TOKEN_PREFIX = 'ewa_';

export const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
export const LIMITS = {
  sessionDays: 14,
  inviteDays: 7,
  resetMinutes: 60,
  mfaChallengeMinutes: 10,
  mfaAttempts: 5,
  /** Wrong passwords in a row before password sign-in to the account pauses, and for how long. */
  signInAttempts: 10,
  signInLockMinutes: 15,
} as const;

export const toUser = (r: Pick<TableRow<'ew.users'>, 'id' | 'email' | 'display_name'>): User => ({
  id: r.id,
  email: r.email,
  displayName: r.display_name,
});

/** A foreign-key or check failure on the role column means the workspace has no such role. */
export function unknownRole(e: unknown, role: string): unknown {
  const code = (e as { code?: string }).code;
  return code === '23503' || code === '23514'
    ? new DomainError('VALIDATION_FAILED', `This workspace has no role "${role}"`, { field: 'role' })
    : e;
}

export function isUniqueViolation(e: unknown): boolean {
  return (e as { code?: string }).code === '23505';
}

/** A recovery code: ten letters and digits people can read out, in two groups. */
export function recoveryCode(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 10; i++) out += alphabet[randomInt(alphabet.length)] ?? 'a';
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

export const normalizeRecovery = (code: string): string => code.toLowerCase().replace(/[^a-z0-9]/g, '');

let dummyHash: Promise<string> | undefined;

/** Verified when the email is unknown, so a wrong email and a wrong password take the same time. */
export function timingDummy(): Promise<string> {
  dummyHash ??= hash('not-a-real-password-for-timing', ARGON);
  return dummyHash;
}

export function validName(name: string, max: number, message: string, field: string): string {
  const v = name.trim();
  if (v.length < 1 || v.length > max) throw new DomainError('VALIDATION_FAILED', message, { field });
  return v;
}
