# Sandboxes

Status: building (2026-12-25). Work package: WP-06. Decision record: ADR 0029.

A sandbox is a copy of a workspace where people try changes (new objects, a module upgrade, an
AI-composed workflow) without touching the real one. When the result is right, its changes are
promoted to the real workspace through the same change pipeline. Then the sandbox can go.

## Rules

- A sandbox is a workspace of its own: its own schema, its own rows, the same isolation. It records
  the workspace it came from (its source) and the source's metadata at the moment of the copy (its
  base).
- Creating one needs `manageMetadata` in the source. The person creating it is its only member and
  its owner; they can invite others as in any workspace.
- What is copied: the metadata (modules and the workspace's own layer, as version 1), the
  workspace settings, logo and time zone, numbering sequences and the workspace's own exchange
  rates. With "copy records", every record of every object. Records over 200,000 in total: refused,
  make an empty sandbox instead.
- What is never copied: members, invitations, agents and their tokens, connections and their
  secrets, webhooks, AI settings and usage, workflow runs and inbox, audit history.
- A sandbox never calls outside services: HTTP and email through connections are refused there,
  whatever is configured. It is for trying things, not for doing them.
- Sandboxes cannot have sandboxes.
- Promote: the sandbox's changes since its base (modules installed, upgraded or removed; entries of
  its own layer added, changed or removed) become one change set applied to the source, with every
  check, destructive-change approval and a new version there. If the source changed the same
  module or entry since the base, that is a conflict: nothing is applied and the conflicts are
  listed. Records are never promoted.
- Preview before promote: the change set and the source's check report.
- Delete: the sandbox's schema and every row it owns are removed. Only metadata managers of the
  source (or the sandbox's owner) delete it.

## Commands (in the source workspace)

- `sandboxes.list`: name, created, by, data, promoted.
- `sandboxes.create {name, copyRecords}`: returns the new workspace id.
- `sandboxes.preview {sandbox}`: the change set, conflicts and the source's report.
- `sandboxes.promote {sandbox, approveDestructive?}`: applies it; returns the new source version.
- `sandboxes.delete {sandbox}`.
- `sandboxes.current` (in any workspace): whether this workspace is a sandbox, and of what.

## Acceptance

- A sandbox with copied records shows the same records; editing them changes nothing in the source.
- A field added in the sandbox, then promoted, exists in the source as a new version; rollback works.
- A conflicting change in the source blocks promotion with a readable list.
- A connection call in a sandbox is refused.
- Deleting a sandbox leaves no rows and no schema behind.
