# Progress

Last updated: 2026-12-28. Everything up to pull request #32 is on `main`.
Status of every package, with notes: [work-packages.json](work-packages.json).
Older session notes, with what each asked approval for: [docs/progress](docs/progress).

## Latest session (2026-12-28): pull requests #25 to #32 merged

The owner asked for all open pull requests to be merged, knowing that CI could not run (GitHub billing). They went
in order with merge commits, #25 first, each with `main` as its base. The files on `main` are the same as on
`build/sidebar`, which passed the gates, the phone journeys and the production smoke test on the built bundles
without Docker.

Never run on this code, and first to do once billing works, by running CI on `main`:

- the clean-room provenance check, which needs the reference codebase and runs only in CI;
- the production images and the container smoke test. WP-45 stays partial until they pass.

## Earlier session (2026-12-28): the sidebar

At the owner's request, docs/specs/sidebar.md. The icon rail became a sidebar that opens and folds, with groups
the workspace arranges, room for many entries, and the logo of epochweave.com everywhere (app, staff console,
browser tabs).

- People rename, re-icon and remove what they made (groups, links, saved views). Records, screens and reports
  are moved, grouped and hidden, and keep their own names.
- A workspace with two or more modules and no saved arrangement now starts with a group per module.
- The sidebar can be edited on a phone, which was not possible before.
- Workflows and their runs share one entry with two tabs, at `/workflows`; the Builder no longer lists workflows,
  and old addresses lead to the new ones. People who cannot change workflows see only their runs, without links
  to an editor they cannot open (those links were broken before).
- The workflow list says how each is doing (last run, runs and failures in 30 days) instead of its steps and module;
  runs name the record, who started them and what went wrong. New read command `workflows.activity`
  (`manageMetadata`); `workflows.runs` finds a person's own runs in the database, where before they had to be among
  the latest 200 of everybody's. A refused status change now uses the names on the buttons, not keys.
- Editing a layout, report or dashboard no longer opens the sidebar for editing under the same Save. A group's
  "…" renames it, adds a link to it or starts editing.
- Checks: gates 156 of 156; 11 phone journeys, one new (an owner makes a group by touch, a client sees it);
  walked on a laptop as owner and client, with 54 entries in 6 groups. First load 454.8 to 458.8 KB (+0.9 %).
  The production smoke test passed on the built bundles.
  No load test.
- Not done: real phones, CI (blocked by billing).

Nothing here widens what anyone may see or do: saving goes through `navigation.save` and `manageViews` as
before, and report definitions gained one optional mark (`front`).

## Earlier session (2026-12-27, night): WP-51, equipment hire, the first demo

docs/specs/WP-51-equipment-hire.md, ADR 0049 and 0050. `modules/equipment-hire` is a normal module: bookings
that never promise the same thing twice, hand-over, returns in parts, charges, deposits, payments, papers, a
first screen and a sample week. No hire concept is in the platform. The timed report with the ranked gaps is
docs/reports/WP-51-first-demo.md; the script to show it, docs/demo-equipment-hire.md.

- The platform gained capacity (things that can run out, counted under a lock), fields that take their value
  from the linked record, dates that start as today, and a page that stays with a workflow until it is done.
- **Found while testing, and fixed:** on an owner's phone no record could be opened below the setup
  checklist; a workflow button made the page wider than the phone; "Cancelled" was ticked on records that
  were never cancelled; blank amounts were printed.
- Checks: gates 156 of 156; 39 module tests, among them 20 bookings at once for 7 tents (it fails without
  the lock in most runs); 10 phone journeys; the demo script followed step by step; production smoke test;
  load against WP-50 in two rounds, p95 within 5 % either way. This machine still misses the targets (reads
  about 400 to 440 ms, writes 500 to 600 ms). First load 453.1 to 454.8 KB (+0.4 %).
- **A freeze found by the double booking test, and fixed:** a save read the workspace's settings on a second
  database connection while holding its first. Twenty at once waited for each other until they timed out
  after 10 s. It could also happen since WP-49 in accounting. Settings are now read on the save's own
  connection; the new test fails every time without that.
- A capacity check takes about 20 ms beside 120,000 booked lines.
- Not done: real phones, CI (blocked by billing), a real hire business.

Needs human approval:

- **Money:** how a booking's total, late, damage and missing charges, and the customer's balance are worked
  out, and that a settled booking keeps them. A filled price stays when the price list changes.
- **Every save of a record** now also checks capacity, in its transaction, for objects that declare one.
- **Permissions:** `capacity.free` counts records the person may not read and tells only how many are free.
- **Change pipeline:** it refuses capacity and filled fields that name fields that do not fit.

Phase 1 stops here for the owner, except WP-45, which waits for CI.

## Done

| Area                                   | What works                                                                                                                                                                 | Proof                                                        |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| WP-01 scaffold                         | Monorepo, strict TS 6, boundary tags, generators, licence gate (npm and Rust), CI, boundary and provenance checks                                                          | `pnpm gates`, `pnpm check`                                   |
| WP-02 infra                            | Postgres 17, Valkey, OpenFGA, Restate, ClickHouse, PowerSync                                                                                                               | `pnpm infra:up`                                              |
| WP-04 identity (partial)               | See above; missing OIDC, password reset, MFA                                                                                                                               | `platform-identity`                                          |
| WP-05 layering (partial)               | Layer resolution, ownership, element merge, three-way upgrade merge                                                                                                        | `platform-layering`                                          |
| WP-06 change pipeline (partial)        | Apply plans and runs storage changes with metadata; missing sandbox copies                                                                                                 | `platform-change-pipeline`                                   |
| WP-07 tenancy + data                   | See above; restore of deleted records and keyset paging (2026-12-24 evening)                                                                                               | `platform-tenancy`, `platform-data`                          |
| WP-08 commands + API                   | REST, GraphQL, MCP and OpenAPI over one command bus (`apps/api`); event relay worker (`apps/worker`)                                                                       | `platform-commands`, `platform-api-gen`, `api`, `worker`     |
| WP-09 access control                   | Roles as data (per-object read/create/update/delete, all or own), record sharing, agents limited to their person, OpenFGA via an outbox (ADR 0010)                         | `platform-authz` (real OpenFGA), `api`                       |
| WP-13 status flows                     | Flows as data on status fields, guards and save/transition rules from validation models, role-limited transitions, `record.transitioned` events (ADR 0011)                 | `runtime-flows`, `api`                                       |
| WP-14 workflows                        | Durable runs on Postgres: typed steps checked at save, record-event triggers (exactly once), approvals/forms/delays, replay-safe side effects, loop limit (ADR 0012)       | `runtime-workflows`, `runtime-server`                        |
| WP-15 sandboxed code                   | Extism plugins at record.prepare/validate and workflow.step with capped memory, deadlines, scoped host functions; JavaScript code steps in QuickJS (ADR 0013)              | `runtime-wasm-host`, `runtime-server`, `module-fixture-wasm` |
| WP-14b workflow triggers               | Schedules in the workspace time zone (fire once per due time, heal missed syncs), HMAC-signed webhooks with sealed secrets and delivery ids                                | `runtime-server`, `api`, `platform-secrets`                  |
| WP-32 connections                      | Web API and SMTP connections with sealed write-only secrets, SSRF-proof outbound client, httpRequest/sendEmail steps with idempotency keys, ew_http for plugins (ADR 0014) | `platform-connections`, `runtime-server`                     |
| WP-10 events                           | See above                                                                                                                                                                  | `platform-events`                                            |
| WP-11 models in the platform (partial) | `model` components, element-level layering, `ctx.models`                                                                                                                   | `runtime-module-host`, `module-fixture-calc-extension`       |
| WP-12 logic engine                     | Typed formula language, calculation models, exact numbers, trace, limits, WebAssembly                                                                                      | `kernel-rs`, `kernel-ts`, `pnpm check:kernel-purity`         |
| WP-30 composer evals                   | 100 cases on the real platform, scores, reports, baseline comparison, nightly workflow (needs a model key)                                                                 | `composer-evals`                                             |
| WP-16 module system                    | Install planner, validation, tiers, signed packages, CLI, scenarios, registry adapter for the pipeline                                                                     | `runtime-module-host`, `sdk`                                 |

## Owner decisions (2026-12-24)

- Every ADR (0001 to 0017) and every package that was waiting for review is approved.
- An outside security review comes before launch (WP-31).
- Merges to `main` go through the owner's pull request (#1, `build/walking-skeleton`), with CI green.
  Merge it with "Create a merge commit" so every commit, with its date, lands on `main`.
- The eval model and key stay as the owner set them.
- No legal review or study notes (WP-03 dropped): the reference CRM is named nowhere in the
  repository; the provenance check reads its address from the repository variable
  `PROVENANCE_REFERENCE_REPO`.
- From here the agent makes every technical decision itself and records it here or in an ADR.

## Next (in order)

1. Composer follow-ups: scenario editing in the UI, workflows in
   tests (needs sandbox workspaces, WP-06), AI chat and agents on the same gateway. Web app follow-ups: flow and model editors, editing steps inside branches on the canvas,
   calendar view, OR filter groups, favourites, a phone layout of list rows as cards, layout
   editing of the create drawer, http-only cookie sessions
   (ADR 0015).
2. Hardening (WP-31), then dashboards (WP-28); mobile offline (WP-25) last.
3. Access follow-ups: teams commands, field-level permissions, share cleanup when a person leaves,
   refresh starter-role grants when capabilities are added.
4. Rate limits backed by Valkey when the API runs in more than one process.

## Open problems

- Database pools now handle idle connections the server ends (a warning, not a crash; this was
  the occasional "terminating connection" error in API tests). A test helper still leaves one
  pool open when the test drops its database: find it (it shows as a DatabaseWarning).

- Licence review: the PowerSync service (offline sync) is not under an allowlisted licence;
  decide before WP-25 whether to keep it, license it, or replace it (Restate was replaced, ADR 0012).

- Quantities have no units yet (money has currencies).
- Modules in the repository still load from TypeScript; outside modules arrive as signed packages
  (ADR 0030). Publishing the SDK and CLI to npm is still to do.
- PowerSync sync rules (`infra/powersync/sync-rules.yaml`) reference tables that WP-07 will create.
- Existing Rust code was never formatted with one rustfmt config, so `cargo fmt --check` is not a
  gate yet; format once in a commit without logic changes, then add it to CI.

## Environment notes

- Rust via rustup (stable) with the wasm32-unknown-unknown target. Without it, build the
  development host: `node libs/kernel/kernel-rs/build.mjs --dev-cli` and set
  `EW_ENGINE_DEV_CLI=libs/kernel/kernel-rs/pkg/ew-engine-dev`.
- Docker runs the infra; ports 55432 (Postgres), 56379 (Valkey), 58080 (OpenFGA),
  58070/59070 (Restate), 58123 (ClickHouse), 58090 (PowerSync).
