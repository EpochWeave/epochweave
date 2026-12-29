import { z } from 'zod';

/**
 * Access is data. A workspace defines its own roles; each role carries grants. Grants only add
 * access to records (there is no deny), and `hide` keeps fields of them back (ADR 0055), so a person's access is the union of what their roles grant, and an
 * agent's is the intersection of its own role with its user's.
 */

/** Workspace-wide abilities that are not about records. */
export const CAPABILITIES = [
  'manageMetadata',
  'manageMembers',
  'manageRoles',
  'manageConnections',
  'manageViews',
  'useConnections',
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** Record actions. Read, update and delete can be granted on every record or only on records you own. */
export const RECORD_ACTIONS = ['read', 'create', 'update', 'delete'] as const;
export type RecordAction = (typeof RECORD_ACTIONS)[number];

const scope = z.enum(['all', 'own']);
export const objectGrantSchema = z
  .object({
    read: scope.optional(),
    create: z.boolean().optional(),
    update: scope.optional(),
    delete: scope.optional(),
    /** Fields holders of the role neither see nor change, by key. */
    hide: z
      .array(z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/))
      .max(200)
      .optional(),
  })
  .strict();
export type ObjectGrant = z.infer<typeof objectGrantSchema>;

/** Object key, or "*" for every object in the workspace, including ones added later. */
const objectKey = z.string().regex(/^(\*|[a-z][a-z0-9]*(\.[a-z][a-zA-Z0-9]*)+)$/, 'Use "*" or an object key such as custom.task');

export const grantsSchema = z
  .object({
    capabilities: z.array(z.enum(CAPABILITIES)).max(CAPABILITIES.length).default([]),
    objects: z.record(objectKey, objectGrantSchema).default({}),
  })
  .strict();
export type Grants = z.infer<typeof grantsSchema>;

export const roleKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{1,39}$/, 'Use 2 to 40 lowercase letters, digits or _ starting with a letter');

export const roleInputSchema = z
  .object({
    key: roleKeySchema,
    label: z.string().trim().min(1).max(80),
    description: z.string().max(500).default(''),
    grants: grantsSchema,
  })
  .strict();
export type RoleInput = z.infer<typeof roleInputSchema>;

export interface Role extends RoleInput {
  /** System roles exist in every workspace and cannot be changed or removed. */
  readonly system: boolean;
  readonly version: number;
}

/** The one role every workspace has and always keeps a holder of. It can do everything. */
export const OWNER_ROLE = 'owner';

const everything: Grants = {
  capabilities: [...CAPABILITIES],
  objects: { '*': { read: 'all', create: true, update: 'all', delete: 'all' } },
};

/**
 * Roles a new workspace starts with. Apart from the owner they are ordinary data: the workspace
 * can change or remove them and add its own.
 */
export const STARTER_ROLES: readonly (RoleInput & { system: boolean })[] = [
  { key: OWNER_ROLE, label: 'Owner', description: 'Full access, including ownership.', system: true, grants: everything },
  { key: 'admin', label: 'Admin', description: 'Full access except managing owners.', system: false, grants: everything },
  {
    key: 'member',
    label: 'Member',
    description: 'Reads and edits all records; deletes their own; uses connections.',
    system: false,
    grants: { capabilities: ['useConnections'], objects: { '*': { read: 'all', create: true, update: 'all', delete: 'own' } } },
  },
  {
    key: 'client',
    label: 'Client',
    description: 'Uses the finished system: reads and edits records and deletes their own. Does not see or change its setup.',
    system: false,
    grants: { capabilities: [], objects: { '*': { read: 'all', create: true, update: 'all', delete: 'own' } } },
  },
  {
    key: 'viewer',
    label: 'Viewer',
    description: 'Reads all records.',
    system: false,
    grants: { capabilities: [], objects: { '*': { read: 'all' } } },
  },
];
