# 0031. A separate staff console with its own accounts, an append-only action log, and customer-approved support access

Date: 2026-12-25. Status: accepted (owner's direction 2026-12-25). Security: needs human review
before merge.

## Decision

- Staff work in their own app and API process (`apps/admin`, `apps/admin-api`) on the same
  platform and database. The customer API carries no staff routes, so a missed check there cannot
  grant staff powers.
- Staff accounts live in their own table with their own sessions. Two-factor is required, sessions
  are short and sent as strict same-site, HTTP-only cookies, and sensitive actions ask for a fresh
  code.
- Every staff write and every read inside a customer's workspace goes to an append-only, hash-
  chained log in the same transaction. The database refuses edits and deletes to it.
- Staff see a workspace's facts (size, status, modules), never its records. To see its setup they
  need a time-limited grant that the workspace's owners approve and can end. Grants are read-only.
- The console reviews and governs. It builds nothing: workspace customisation stays in the
  workspace; reusable work ships as modules through the registry, ours included.
- Module reviewers are staff; `ew.platform_roles` goes. Verified publishers need two reviewers.

## Consequences

- One more process to deploy and protect; it can sit behind a VPN or allowlist (`ADMIN_ALLOWED_IPS`).
- Like the worker, the console's API reads across workspaces through the owner connection for now;
  a narrower database login of its own is part B of WP-35.
- The registry signing key lives only with the console's API.
- Support cannot help inside a workspace until its owners approve; that is the point.
- The log grows forever; archiving it is an operations task for later.
