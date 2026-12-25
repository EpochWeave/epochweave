# Operator console

Status: built (2026-12-25). Work package: WP-35. Decision record: ADR 0031. Owner's direction
(2026-12-25): a separate staff-only console on the same platform; staff never build modules or
customise workspaces there; support sees inside a workspace only after the customer approves.

## Shape

- `apps/admin-api`: its own NestJS process on its own address (deployable behind a VPN or an IP
  allowlist). It composes the same platform (`@ew/runtime/server`) as the API and worker, so it
  reads the same database. The customer API (`apps/api`) has no staff routes.
- `apps/admin`: its own React app, built from `@ew/ui/components` like the customer app.
- `libs/platform/staff`: staff accounts, sign-in, sessions, roles, the staff action log and support
  access grants. Nothing in it knows about customer accounts.

## Staff accounts

- A table of their own (`ew.staff`), never a flag on `ew.users`. A customer account cannot become
  staff, and a customer token means nothing to the console.
- No sign-up. The first owner is created on the server: `pnpm nx run admin-api:create-owner
  --email=<address>` prints a one-time invite link (24 hours). Owners invite other staff the same
  way from the console.
- Accepting an invite sets a password (the platform's password policy) and enrols an authenticator
  app. Two-factor is required: there is no session without it.
- Sign-in: email, password, then the authenticator code. Five wrong attempts lock sign-in for
  fifteen minutes. Answers never say whether an email exists.
- Sessions: an opaque token stored hashed, sent as an `HttpOnly; Secure; SameSite=Strict` cookie
  scoped to the console. They end after 30 minutes idle or 8 hours in total. Every request that
  changes something must also carry the `X-EW-Staff: 1` header (a cross-site form cannot send it).
- Sensitive actions ask for a fresh authenticator code: suspending a workspace or publisher,
  pulling a version, revoking a publisher's key, and every change to staff.
- Owners can suspend staff, change roles and reset a staff member's two-factor. A reset, like
  restoring a suspended person, ends their sessions and makes a new one-time link: they set a
  password and enrol again. An owner cannot suspend or demote themselves, and the last owner stays.

## Roles

| Role       | Can                                                                          |
| ---------- | ---------------------------------------------------------------------------- |
| owner      | Everything, including staff                                                  |
| reviewer   | Module review, publishers, the catalog's featured list                       |
| support    | Clients, notes, support access, a workspace's setup under a grant            |
| operations | Clients (read), suspend and restore workspaces                               |

Everyone can read the staff action log entries about their own work; owners read all of it.

## Staff action log

- Every staff write is recorded in the same transaction as the change: who, what, the target, the
  reason the staff member gave, details, address, and time. Reads of a customer's workspace under a
  grant are recorded too.
- Append-only: the database refuses updates and deletes (a trigger, for every role), and each row
  carries the SHA-256 of the previous row's hash and its own content, so a removed or edited row
  breaks the chain. The console can verify the chain and export the log as CSV.
- Every write asks for a reason (at least five characters).

## Clients

- Workspaces: name, created, owner, members, installed modules, metadata version, status, open
  support access, and failed workflow runs in the last seven days. Search by name or owner email.
- Suspend and restore (operations, owner): a suspended workspace refuses every command with
  `WORKSPACE_SUSPENDED` (HTTP 423) and its workflow runs wait; the customer app shows that the
  workspace is suspended and who to contact. Data is untouched. Other processes see a suspension
  within ten seconds (cached per workspace), the one that made it at once.
- Notes on a workspace (support): free text with author and time. Notes are staff-only.

## Support access

- Support asks for access to a workspace with a reason and a duration (1, 24 or 72 hours).
- The workspace's owners see the request in the customer app (Settings > Support access) and
  approve or decline it. They can end an approved grant at any time. Requests not answered in
  seven days expire.
- With an approved grant the staff member can read the workspace's setup (objects and fields,
  workflows, installed modules, settings) and its workflow runs. Not records. Nothing can be
  changed through a grant.
- Every read under a grant is logged, and the workspace's owners see those entries on the same page.

## Modules and publishers

- The review queue moves from the customer app to the console (reviewer, owner). For each waiting
  version: what changed since the newest approved version (components added, removed or changed),
  permissions added since then, the check report, and the publisher's history.
- Approve, reject and pull as before (reasons required; pull asks for a code).
- Verified publishers need two different reviewers to verify them.
- Featured modules: reviewers mark approved modules as featured; the catalog shows them first.
- Publishers: invite (as before), suspend and restore (a suspended publisher cannot upload; its
  approved versions stay installed and listed until pulled), revoke a key.
- The customer app's Publishing page keeps only the publisher's own tabs (your modules, keys and
  tokens). `ew.platform_roles` is removed. The registry signing key moves to the console's API;
  the customer API and the worker take only the public key.

## Later (WP-35 part B)

A database login of its own for the console's API, narrower than the owner connection it shares
with the worker today. Customer accounts (find, end sessions, lock, reset two-factor), platform settings and feature
switches, announcements, platform health, workspace deletion with a waiting period, data export,
and ownership changes.
