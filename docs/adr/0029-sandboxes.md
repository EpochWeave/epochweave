# 0029. Sandboxes are workspaces; changes are promoted, records never are

Date: 2026-12-25. Status: accepted (owner's standing direction to finish WP-06). Sandbox and
isolation: needs human review before merge.

## Decision

- A sandbox is a full workspace (own schema, rows under the same row-level security) with a link to
  its source and the source's metadata at copy time (`ew.sandboxes`). No second isolation model.
- Metadata and settings are copied; records optionally (capped at 200,000); secrets, members,
  agents, connections, webhooks and history never.
- Sandboxes do not call outside services: the connections layer refuses HTTP and email there.
- Promotion is a three-way comparison (base, sandbox, source now) producing one change set applied
  to the source through the change pipeline; any module or entry both sides changed is a conflict
  and blocks it. Records stay where they are.

## Consequences

- Everything that works in a workspace works in a sandbox, including scenario runs and workflows
  (without outside calls).
- Promoting several module upgrades at once is refused (the pipeline upgrades one module per
  change set); promote, then upgrade the next.
- Deleting a workspace's rows is now a platform operation (`dropTenant`), used for sandboxes only.
