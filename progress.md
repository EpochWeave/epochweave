# Progress

Last updated: 2026-12-28. Everything up to pull request #37 is on `main`.
Status of every package, with notes: [work-packages.json](work-packages.json).
Older session notes, with what each asked approval for: [docs/progress](docs/progress).

## Latest session (2026-12-28): screens show their shape while they load

At the owner's request. In the web app and the staff console every wait for data now shows the screen's own shape, made
of the shadcn Skeleton, instead of a spinner. How: "While data is on its way" in `apps/web/README.md`.

- Lists, record pages and reports are drawn from the workspace's own columns, layout, stages and blocks. What is not
  known yet (the workspace itself, or a page's code) gets the arrangement most workspaces share.
- The app's frame shows before the app's code arrives (`index.html`, `public/ahead.js`; the page policy is unchanged).
- **Found while doing it, and fixed:** record blocks, notifications, dashboards and rates said "nothing yet" before
  they knew; a list could show rows under the columns of a view about to change; Settings opened General for a moment
  in place of Sandboxes; an unknown module loaded forever; on a phone the tabs of views stacked over several lines.
- Checks: gates 147 of 147, `pnpm check`, the production smoke test on the built bundles; 26 new tests, one existing test now waits for the rates to arrive; 11 phone journeys. Layout shift with
  every answer held back 0.7 s, before and after: a record on a laptop 0.09 to 0.04, an invoice on a phone 0.31 to 0,
  the profile on a phone 0.45 to 0, a list on a phone 0.45 to 0; exchange rates went from 0.00 to 0.05 on a phone.
  First load 461.0 to 470.4 KB (+2.0 %).
- Not done: a real phone, CI (blocked by billing). The staff console was looked at with its answers held back, not
  against its API.

## Earlier session (2026-12-28): the file structure

The owner asked for the structure to be made easier to find things in, to maintain and to grow. Nothing changes
for the people who use the platform. Five pull requests, merged the same day without CI, as the owner asked:

- #33: these notes, after the merge of #25 to #32.
- #34, tidying: one date formatter instead of about eleven, five empty libraries and two unused screen parts gone,
  other repeated helpers shared, older session notes moved to `docs/progress`.
- #35, the web app by feature: `apps/web/src/{app,features,shared}`. A feature is used through its `index.ts`, and
  `apps/web/tests/structure.test.ts` fails when that is not kept. How to find things: `apps/web/README.md`.
- #36, the server library: what can be installed is `@ew/runtime/registry`, what staff do is `@ew/runtime/console`,
  and the rest is sorted into `composition`, `saving` and `workspace`.
- #37, the three largest files: the workflow engine (1,691 lines, now 11 files), the metadata contracts
  (1,427, now 13) and the platform's start-up (1,416, now 11). The API and the worker share their common settings.
- Checks on the last one, which holds all five: gates 147 of 147, `pnpm check`, the production smoke test on the built
  bundles without Docker, 11 phone journeys. First load of the web app 458.7 to 461.0 KB (+0.5 %).
- 26 other source files are still over 600 lines, the largest `record-repository.ts` (1,169).
- Not done: CI (blocked by billing), so no provenance check and no containers; real phones; no load test.

Needs human approval (code that moved, meant to behave as before):

- **Money and every save of a record:** `libs/runtime/server/src/saving` holds numbering, currency conversion,
  calculated fields, locks and capacity. `modules/accounting/src/ledger/mirror.ts` holds the lines of a reversal;
  the built accounting module is the same to the byte.
- **Production safety checks** of the settings (`composition/environment.ts`) are now one function for the API and
  the worker. The refusals are the same.

## Earlier session (2026-12-28): pull requests #25 to #32 merged

The owner asked for all open pull requests to be merged, knowing that CI could not run (GitHub billing). They went
in order with merge commits, #25 first, each with `main` as its base. The files on `main` are the same as on
`build/sidebar`, which passed the gates, the phone journeys and the production smoke test on the built bundles
without Docker.

Never run on this code, and first to do once billing works, by running CI on `main`:

- the clean-room provenance check, which needs the reference codebase and runs only in CI;
- the production images and the container smoke test. WP-45 stays partial until they pass.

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
  repository; the provenance check reads its address from the repository secret
  `PROVENANCE_REFERENCE_REPO` (a variable until 2026-12-28).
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
