import { DomainError, sha256, stableStringify } from '@ew/shared/utils';

/** Staff roles (ADR 0031). Not workspace roles: staff are not members of any workspace. */
export const STAFF_ROLES = ['owner', 'reviewer', 'support', 'operations'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

/** What a staff member may do, and which roles allow it. */
export const CAPABILITIES = {
  'staff.manage': ['owner'],
  'log.readAll': ['owner'],
  'modules.review': ['owner', 'reviewer'],
  'publishers.manage': ['owner', 'reviewer'],
  /** Write, test and publish connectors, review uploads and set OAuth apps (ADR 0039). */
  'connectors.manage': ['owner', 'reviewer'],
  /** Review interface uploads (ADR 0051). */
  'interfaces.review': ['owner', 'reviewer'],
  'clients.read': ['owner', 'support', 'operations'],
  'clients.suspend': ['owner', 'operations'],
  'clients.notes': ['owner', 'support'],
  'support.access': ['owner', 'support'],
  'clients.ownership': ['owner'],
  'accounts.read': ['owner', 'support', 'operations'],
  'accounts.manage': ['owner', 'support'],
  'accounts.lock': ['owner', 'operations'],
  'platform.switches': ['owner'],
  'announcements.manage': ['owner', 'operations'],
  'health.read': ['owner', 'reviewer', 'support', 'operations'],
} as const satisfies Record<string, readonly StaffRole[]>;
export type Capability = keyof typeof CAPABILITIES;

export function can(roles: readonly StaffRole[], capability: Capability): boolean {
  const allowed: readonly StaffRole[] = CAPABILITIES[capability];
  return roles.some((r) => allowed.includes(r));
}

export function requireCapability(roles: readonly StaffRole[], capability: Capability): void {
  if (!can(roles, capability)) throw new DomainError('FORBIDDEN', 'Your staff role does not allow this');
}

export function parseRoles(input: readonly string[]): StaffRole[] {
  const out = [...new Set(input)];
  if (out.length === 0) throw new DomainError('VALIDATION_FAILED', 'Give at least one role', { field: 'roles' });
  for (const r of out) {
    if (!(STAFF_ROLES as readonly string[]).includes(r))
      throw new DomainError('VALIDATION_FAILED', `There is no staff role "${r}"`, { field: 'roles' });
  }
  return out as StaffRole[];
}

/** Every staff change carries a reason a person could read later. */
export function checkReason(reason: string): string {
  const r = reason.trim();
  if (r.length < 5) throw new DomainError('VALIDATION_FAILED', 'Give a reason of at least five characters', { field: 'reason' });
  if (r.length > 1000) throw new DomainError('VALIDATION_FAILED', 'Keep the reason under 1,000 characters', { field: 'reason' });
  return r;
}

/** One entry of the staff action log, as hashed. */
export interface LogContent {
  readonly at: string;
  readonly staffId: string | null;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string;
  readonly tenantId: string | null;
  readonly reason: string;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly ip: string | null;
}

/** The first entry's previous hash. */
export const GENESIS = '0'.repeat(64);

/** An entry's hash covers the previous entry's hash, so removing or editing a row breaks the chain. */
export function chainHash(prev: string, e: LogContent): string {
  return sha256(`${prev}\n${stableStringify(e)}`);
}
