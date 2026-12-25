# Security review pack

For the outside security review before launch (owner decision, 2026-12-24). It explains what
EpochWeave is, where the trust boundaries are, what is already defended and where we want the
reviewers to look hardest.

## The system in one paragraph

EpochWeave is a multi-tenant business platform. Each workspace (one company) defines its own
objects, fields, workflows and reports as metadata, often with an AI composer, and installs
modules from a reviewed registry. Customers use a React web app and a REST/GraphQL/MCP API. Staff
use a separate console. All data lives in one PostgreSQL database, with a schema per workspace and
shared platform tables guarded by row-level security. Permissions are checked in OpenFGA.

## Trust boundaries

1. **Browser to customer API** (`apps/api`). The session is an HTTP-only cookie plus a
   custom-header and origin check. Bearer tokens are used for API clients and agents.
2. **Workspace to workspace.** This is the most important boundary.
   - Every runtime query runs as `ew_app` (no `BYPASSRLS`) inside a transaction that sets the
     workspace.
   - Platform tables have RLS policies on `tenant_id`, and each workspace's records live in its
     own schema.
3. **Member to member inside a workspace.** Roles and per-record sharing, checked in OpenFGA on
   every command.
4. **Module code to platform.** Extensions are WebAssembly plugins.
   - They run in worker threads with time and memory limits, no files or network, and host functions scoped to one call.
   - Packages are signed by the registry, and signatures are checked before loading.
5. **Workflows and connections to the internet.** Outbound HTTP refuses private addresses and
   plain http, and secrets are sealed at rest.
6. **Staff to customers** (`apps/admin-api`), a separate process and login.
   - Two-factor is required, plus fresh codes for sensitive actions.
   - Every action goes to an append-only, hash-chained log.
   - Staff see inside a workspace only after its owner approves.
7. **AI composer.** Model output becomes metadata only through the same change pipeline and checks
   as a person's edits. It never runs code.

## What is defended, and where

| Threat                              | Defence                                                                                          | Code / ADR                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| One workspace reads another's data  | `ew_app` without BYPASSRLS, RLS policies, schema per workspace, isolation tests                  | `libs/platform/tenancy` (isolation tests) |
| Stolen session through XSS          | HTTP-only cookie; CSP on API answers                                                             | ADR 0032                                  |
| CSRF                                | SameSite=Strict, custom header (preflight never granted), origin check                           | `apps/api/src/http/create-app.ts`         |
| Password guessing                   | Argon2id; per-address limit; account pause after 10 failures; two-factor; OIDC                   | ADR 0027, 0032                            |
| Expensive queries                   | GraphQL token/depth/field caps; statement timeouts; command rate limits                          | ADR 0028, 0032                            |
| SSRF from workflows and connections | Address checked after DNS and pinned (no rebinding), https only, every redirect checked again    | `libs/platform/connections`               |
| Malicious module                    | Registry review by staff (two reviewers to verify a publisher), Ed25519 signatures, Wasm sandbox | ADR 0030                                  |
| Tampering with history              | Append-only triggers on `ew.audit_log` and `ew.staff_log`; hash chain on the staff log           | ADR 0031, 0032                            |
| Staff abuse                         | Separate process and login, IP allowlist, logged actions, owner-approved read-only access        | ADR 0031                                  |
| Secrets at rest                     | AES-GCM secret box with rotating keys, bound to context                                          | `libs/platform/secrets`                   |
| Spreadsheet formula injection       | `csvCell` on every export                                                                        | ADR 0032                                  |
| Leaky errors and logs               | One error shape, internal errors generic; redacted logs                                          | ADR 0032                                  |

## Where we want the hardest look

1. **Row-level security and the per-workspace schemas.**
   - Can any command, report query, GraphQL path or extension host function read another
     workspace's rows?
   - Pay particular attention to dynamic SQL built from metadata in
     `libs/platform/data/src/infrastructure/record-repository.ts`.
2. **The change pipeline.** Can crafted metadata (field names, formulas, filters, layouts) cause
   SQL or script injection, or a privilege change?
3. **The Wasm extension host and the logic engine.** Look for sandbox escapes, resource exhaustion
   and host function scoping.
4. **Cookie sessions and the bearer path together.** Look at the API's cookie bridge, sign-out and
   session listing.
5. **The staff console.**
   - Grant checks.
   - `confirmCode` reuse.
   - The owner-connection reads.
6. **Workflow webhooks.** Look at signature checks, replay windows and rate limiting.
7. **The AI composer's prompts.** Can workspace data steer it into proposing harmful metadata that
   a person would approve without noticing?

## How to run it

The README covers start-up. `infra/compose.yml` brings up Postgres and OpenFGA, and
`pnpm nx serve api` starts the API. Test accounts can be created with sign-up. A staff owner is
created with `apps/admin-api`'s `create-owner` command. The test suites
(`pnpm nx run-many -t test`) include isolation, permission and sandbox tests; reviewers can add
their own next to them.

## Known gaps (not findings)

- The owner database login is shared by the API, worker and console API (ADR 0033).
- There is no distributed tracing yet, only request ids in logs.
- There is no web application firewall or bot protection in front of sign-up.
- The production runs of the launch criteria are still to do.
