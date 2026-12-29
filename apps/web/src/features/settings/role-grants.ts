export type Scope = 'all' | 'own';
export interface ObjectGrant {
  read?: Scope;
  create?: boolean;
  update?: Scope;
  delete?: Scope;
  hide?: string[];
}
export interface Role {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  readonly grants: { capabilities: string[]; objects: Record<string, ObjectGrant> };
  readonly system: boolean;
  readonly version: number;
}

/** Every object of the workspace, also ones made later. */
export const EVERY = '*';

export const CAPABILITY_LABEL: Record<string, string> = {
  manageMetadata: 'Change objects, fields, flows and workflows',
  manageMembers: 'Invite and remove members',
  manageRoles: 'Define roles',
  manageConnections: 'Manage connections to other services',
  manageViews: 'Save views for everyone',
  useConnections: 'Use connections (the assistant, trying actions)',
};

/** What a grant lets someone do, as people say it: "Sees all, adds, edits own". Empty when it gives nothing. */
export function grantText(g: ObjectGrant | undefined): string {
  const said = [
    g?.read !== undefined ? `sees ${g.read}` : '',
    g?.create === true ? 'adds' : '',
    g?.update !== undefined ? `edits ${g.update}` : '',
    g?.delete !== undefined ? `deletes ${g.delete}` : '',
  ]
    .filter(Boolean)
    .join(', ');
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/** The objects with one grant changed; a grant that says nothing is left out. */
export function withGrant(objects: Record<string, ObjectGrant>, key: string, grant: ObjectGrant): Record<string, ObjectGrant> {
  const clean: ObjectGrant = Object.fromEntries(
    Object.entries(grant).filter(([, v]) => v !== undefined && v !== false && !(Array.isArray(v) && v.length === 0)),
  );
  const { [key]: _old, ...rest } = objects;
  return Object.keys(clean).length > 0 ? { ...rest, [key]: clean } : rest;
}

/** A key for a new role from its name ("Front desk" is front_desk), that no other role has. */
export function roleKey(label: string, taken: readonly string[]): string {
  const words = label
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/^[^a-z]+/, '')
    .slice(0, 36);
  const base = words.length > 1 ? words : 'role';
  let key = base;
  for (let n = 2; taken.includes(key); n++) key = `${base}_${String(n)}`;
  return key;
}
