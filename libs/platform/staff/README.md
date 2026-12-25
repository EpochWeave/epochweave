# @ew/platform/staff

Staff accounts for the operator console: sign-in with required two-factor, sessions, roles, the append-only action log and customer-approved support access (ADR 0031).

- **Owner:** platform team
- **Tags:** scope:platform, type:lib

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## Public API

- `StaffService`: the first owner (server only), invites, accepting an invite (password and
  authenticator), sign-in in two steps, sessions (30 minutes idle, 8 hours in all), fresh codes for
  sensitive actions (`confirmCode`), roles, suspension and two-factor resets. Lockout after five
  failures for fifteen minutes.
- `StaffLog`: appends inside the caller's transaction; list, CSV and `verify` (walks the hash chain).
  The database refuses updates, deletes and truncation.
- `SupportGrants`: staff request access (1, 24 or 72 hours); the workspace's owners approve, decline
  or end it from their own app (`list`, `decide`, `end`, `workspaceLog` run inside the workspace's
  transaction under row-level security); `read` runs a read under a live grant and logs it.
- `STAFF_MIGRATIONS`, roles and capabilities.

Staff tables are read through the owner connection only; the customer runtime role has no rights
on them except deciding its own workspace's grants.
