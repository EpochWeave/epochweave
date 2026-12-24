# 0010. Access control: roles are data, relationships live in OpenFGA

Status: Accepted, approved by the owner on 2026-12-24. Date: 2026-12-23.

## Context

WP-08 shipped four fixed roles (owner, admin, member, viewer) with fixed permissions in code.
Businesses need their own roles ("sales sees only their own deals"), sharing of single records,
and AI agents that never exceed the person they act for. ADR 0002 chose OpenFGA (Apache-2.0) for
relationship-based access.

## Decision

1. **Roles are workspace data** (`ew.roles`). A role has grants: workspace capabilities
   (`manageMetadata`, `manageMembers`, `manageRoles`) and per-object record actions (read, create,
   update, delete), where read, update and delete are `all` or `own`; `"*"` covers every object,
   including objects added later. Grants only add access. A new workspace starts with four editable
   roles; only `owner` is built in, cannot change, and every workspace keeps one holder of it.
2. **Relationships live in OpenFGA** (one store per deployment, one model, workspace id in every
   object id). Role grants and assignments, record shares (to a person or a role) and agent roles
   are tuples. Facts that follow from a record (its object, its owner, the object's workspace) are
   sent as contextual tuples with each check, so creating a record writes nothing to OpenFGA and
   ownership can never be stale.
3. **Postgres and OpenFGA stay consistent through an outbox.** Every tuple change is written to
   `ew.authz_changes` in the same transaction as the data it follows (roles, memberships, agents,
   shares) and applied to OpenFGA in order by one process at a time, with idempotent writes
   (OpenFGA ≥ 1.10 ignores duplicates and missing deletes). Changes people rely on at once
   (sign-up, accepting an invitation, role, member and agent changes) are applied with `settle`
   before the request returns: it waits for another process's turn (up to 5 s) and applies until
   every change queued before it is in OpenFGA. The worker's `flush` never waits and retries
   failures. If OpenFGA is down, the change stays queued and the request still succeeds. Applying
   holds one pooled connection at a time, never two (the owner pool is small).
4. **Commands check access.** A command declares a workspace capability or `member`; record
   commands check each record (`can_read`, `can_update`, `can_delete`). A record you cannot read
   looks missing. Lists are limited to what you may read: everything, or your own records plus the
   records shared with you.
5. **Agents** are credentials a person creates (token shown once). An agent has its own role and is
   checked as itself and as its person; it is allowed only what both are. It works only in its
   workspace and stops when revoked, expired, or when its person leaves.
6. **No privilege escalation by grants**: nobody grants a capability they lack, and only owners
   give or take the owner role.

## Consequences

- OpenFGA is a hard dependency of the API and worker (pinned v1.23.1; CI runs it).
- "Shared with me" lists use ListObjects and are capped (1000 per object); very wide sharing needs
  a different listing strategy later.
- Not yet: field-level permissions, teams in the API (the model has them), deny rules, and
  removing shares when a person leaves (they lose access anyway, since membership is checked first).
- Someone holding `manageRoles` can widen record access of roles, including their own; treat it as
  an administrator capability.
