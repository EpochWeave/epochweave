import type { Capability, Grants, RecordAction } from './grants';

/** One relationship: `user` has `relation` on `object` (OpenFGA tuple). */
export interface Tuple {
  readonly user: string;
  readonly relation: string;
  readonly object: string;
}

/**
 * Object identifiers. Every non-user object carries the workspace id, so relationships of one
 * workspace never name another's objects.
 */
export const ids = {
  user: (id: string): string => `user:${id}`,
  agent: (id: string): string => `agent:${id}`,
  workspace: (tenantId: string): string => `workspace:${tenantId}`,
  role: (tenantId: string, key: string): string => `role:${tenantId}/${key}`,
  roleAssignees: (tenantId: string, key: string): string => `role:${tenantId}/${key}#assignee`,
  team: (tenantId: string, teamId: string): string => `team:${tenantId}/${teamId}`,
  teamMembers: (tenantId: string, teamId: string): string => `team:${tenantId}/${teamId}#member`,
  object: (tenantId: string, objectKey: string): string => `object:${tenantId}/${objectKey}`,
  record: (tenantId: string, objectKey: string, recordId: string): string => `record:${tenantId}/${objectKey}/${recordId}`,
};

export const CAPABILITY_RELATION: Readonly<Record<Capability, string>> = {
  manageMetadata: 'metadata_manager',
  manageMembers: 'member_manager',
  manageRoles: 'role_manager',
  manageConnections: 'connection_manager',
  /** Save and change views everyone in the workspace sees. */
  manageViews: 'view_manager',
  /** Run actions of the workspace's connections directly (the assistant, Try); managers have it too. */
  useConnections: 'connection_user',
};

/** The object-level relation for each action and scope. */
export const ACTION_RELATION: Readonly<Record<RecordAction, { all: string; own?: string }>> = {
  read: { all: 'reader', own: 'own_reader' },
  create: { all: 'creator' },
  update: { all: 'editor', own: 'own_editor' },
  delete: { all: 'deleter', own: 'own_deleter' },
};

/** The record-level relation that decides an action on one record. */
export const RECORD_RELATION: Readonly<Record<Exclude<RecordAction, 'create'>, string>> = {
  read: 'can_read',
  update: 'can_update',
  delete: 'can_delete',
};

/** The relationships that make a role's grants true. */
export function grantTuples(tenantId: string, roleKey: string, grants: Grants): Tuple[] {
  const who = ids.roleAssignees(tenantId, roleKey);
  const out: Tuple[] = grants.capabilities.map((c) => ({ user: who, relation: CAPABILITY_RELATION[c], object: ids.workspace(tenantId) }));
  for (const [key, g] of Object.entries(grants.objects)) {
    const object = key === '*' ? ids.workspace(tenantId) : ids.object(tenantId, key);
    const rel = (action: RecordAction, value: 'all' | 'own' | boolean | undefined): void => {
      if (value === undefined || value === false) return;
      const r = ACTION_RELATION[action];
      out.push({ user: who, relation: value === 'own' ? (r.own ?? r.all) : r.all, object });
    };
    rel('read', g.read);
    rel('create', g.create);
    rel('update', g.update);
    rel('delete', g.delete);
  }
  return dedupe(out);
}

export function assignmentTuple(tenantId: string, roleKey: string, principal: string): Tuple {
  return { user: principal, relation: 'assignee', object: ids.role(tenantId, roleKey) };
}

const key = (t: Tuple): string => `${t.user}|${t.relation}|${t.object}`;

export function dedupe(ts: readonly Tuple[]): Tuple[] {
  const seen = new Map<string, Tuple>();
  for (const t of ts) seen.set(key(t), t);
  return [...seen.values()];
}

/** What to write and delete to go from one set of relationships to another. */
export function diffTuples(from: readonly Tuple[], to: readonly Tuple[]): { writes: Tuple[]; deletes: Tuple[] } {
  const a = new Set(from.map(key));
  const b = new Set(to.map(key));
  return { writes: dedupe(to.filter((t) => !a.has(key(t)))), deletes: dedupe(from.filter((t) => !b.has(key(t)))) };
}
