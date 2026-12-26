/**
 * The OpenFGA authorization model (schema 1.1), written as the JSON the API takes. In DSL form:
 *
 *   type user
 *   type agent
 *   type team       member: [user, agent]
 *   type role       assignee: [user, agent, team#member]
 *   type workspace  metadata_manager, member_manager, role_manager, connection_manager, view_manager,
 *                   connection_user: [role#assignee] or connection_manager
 *                   reader, creator, editor, deleter: [role#assignee]
 *                   own_reader: [role#assignee] or reader      (likewise own_editor, own_deleter)
 *   type object     workspace: [workspace]
 *                   reader: [role#assignee] or reader from workspace   (likewise creator, editor, deleter)
 *                   own_reader: [role#assignee] or reader or own_reader from workspace   (likewise own_*)
 *   type record     parent: [object]; owner: [user, agent]
 *                   viewer, editor: [user, agent, team#member, role#assignee]
 *                   shared: viewer or editor
 *                   can_update: editor or editor from parent or (owner and own_editor from parent)
 *                   can_read: viewer or can_update or reader from parent or (owner and own_reader from parent)
 *                   can_delete: deleter from parent or (owner and own_deleter from parent)
 *
 * `object#workspace`, `record#parent` and `record#owner` are never stored: they follow from the
 * record itself and are sent with each check as contextual tuples, so creating a record needs no
 * write to OpenFGA.
 */

type Userset = Record<string, unknown>;
const direct: Userset = { this: {} };
const rel = (relation: string): Userset => ({ computedUserset: { relation } });
const from = (tupleset: string, relation: string): Userset => ({
  tupleToUserset: { tupleset: { relation: tupleset }, computedUserset: { relation } },
});
const anyOf = (...child: Userset[]): Userset => ({ union: { child } });
const allOf = (...child: Userset[]): Userset => ({ intersection: { child } });

type TypeRef = { type: string; relation?: string };
const ROLE: TypeRef = { type: 'role', relation: 'assignee' };
const TEAM: TypeRef = { type: 'team', relation: 'member' };
const USER: TypeRef = { type: 'user' };
const AGENT: TypeRef = { type: 'agent' };

function typeDef(type: string, relations: Record<string, { def: Userset; direct?: TypeRef[] }> = {}): Record<string, unknown> {
  const rels = Object.entries(relations);
  if (rels.length === 0) return { type };
  return {
    type,
    relations: Object.fromEntries(rels.map(([k, v]) => [k, v.def])),
    metadata: { relations: Object.fromEntries(rels.map(([k, v]) => [k, { directly_related_user_types: v.direct ?? [] }])) },
  };
}

const SCOPED = ['reader', 'editor', 'deleter'] as const;

const workspaceRelations = {
  metadata_manager: { def: direct, direct: [ROLE] },
  member_manager: { def: direct, direct: [ROLE] },
  role_manager: { def: direct, direct: [ROLE] },
  connection_manager: { def: direct, direct: [ROLE] },
  connection_user: { def: anyOf(direct, rel('connection_manager')), direct: [ROLE] },
  view_manager: { def: direct, direct: [ROLE] },
  creator: { def: direct, direct: [ROLE] },
  ...Object.fromEntries(
    SCOPED.flatMap((r) => [
      [r, { def: direct, direct: [ROLE] }],
      [`own_${r}`, { def: anyOf(direct, rel(r)), direct: [ROLE] }],
    ]),
  ),
};

const objectRelations = {
  workspace: { def: direct, direct: [{ type: 'workspace' }] },
  creator: { def: anyOf(direct, from('workspace', 'creator')), direct: [ROLE] },
  ...Object.fromEntries(
    SCOPED.flatMap((r) => [
      [r, { def: anyOf(direct, from('workspace', r)), direct: [ROLE] }],
      [`own_${r}`, { def: anyOf(direct, rel(r), from('workspace', `own_${r}`)), direct: [ROLE] }],
    ]),
  ),
};

const SHARE_TARGETS = [USER, AGENT, TEAM, ROLE];
const recordRelations = {
  parent: { def: direct, direct: [{ type: 'object' }] },
  owner: { def: direct, direct: [USER, AGENT] },
  viewer: { def: direct, direct: SHARE_TARGETS },
  editor: { def: direct, direct: SHARE_TARGETS },
  shared: { def: anyOf(rel('viewer'), rel('editor')) },
  can_update: { def: anyOf(rel('editor'), from('parent', 'editor'), allOf(rel('owner'), from('parent', 'own_editor'))) },
  can_read: { def: anyOf(rel('viewer'), rel('can_update'), from('parent', 'reader'), allOf(rel('owner'), from('parent', 'own_reader'))) },
  can_delete: { def: anyOf(from('parent', 'deleter'), allOf(rel('owner'), from('parent', 'own_deleter'))) },
};

export const AUTHZ_MODEL = {
  schema_version: '1.1',
  type_definitions: [
    typeDef('user'),
    typeDef('agent'),
    typeDef('team', { member: { def: direct, direct: [USER, AGENT] } }),
    typeDef('role', { assignee: { def: direct, direct: [USER, AGENT, TEAM] } }),
    typeDef('workspace', workspaceRelations),
    typeDef('object', objectRelations),
    typeDef('record', recordRelations),
  ],
} as const;
