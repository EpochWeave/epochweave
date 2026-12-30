# Progress

Last updated: 2026-12-30. Everything up to pull request #59 is on `main`.
Status of every package, with notes: [work-packages.json](work-packages.json).
Older session notes, with what each asked approval for: [docs/progress](docs/progress).

## Latest session (2026-12-30): a garage, end to end

The owner asked for an end-to-end test as a user would do it (WP-63). A garage was set up from sign-up on, only through the
screens, and run by an owner, a front desk and a mechanic on a phone: 60 customers, 70 vehicles, 31 parts and 46 jobs. Each total was
checked against a sum made outside the app. A second workspace tried Accounting, Equipment hire and the interfaces.

Faults that lost work, showed a wrong figure or stopped someone, all fixed:

- **Lost work:** a new workflow went back to its first draft after a reload; text typed in a field on a record page was gone when
  the person went elsewhere; rolling the setup back deleted the data of newer fields without a question.
- **Wrong or misleading figures:** a list of linked records added only its first 50, and added prices without their quantity; a
  report showed 20 rows above a total of all.
- **Stopped someone:** a numbered field that is also required could not be filled in or left; a condition of one stage move held for
  every move; a line of an invoice could not be added where the document hid a field it needs; a sale conflicted with figures worked
  out from its own lines; filters offered only the first 200 linked records; the signing rules shown for web requests were wrong.
- **Done without asking:** removing a member, a role or an agent, and restoring an older version of the setup.
- **Left behind:** a sign-up refused for a taken email made a workspace without an owner.

## Earlier session (2026-12-29): what a first client needs

The owner asked for eleven things after a review of how ready the platform is. Each is a pull request of its own, on top of the
one before.

- **Database logins** (WP-36, [ADR 0052](docs/adr/0052-one-owner-of-the-tables.md)): only a small schema service signs in as the
  owner of the tables. The API, the worker and the console have logins that reach no records and change no table.
- **Calendar view** (WP-53, [spec](docs/specs/views.md)): a month or a week, records over several days, dragging to another day, a
  list by day on a phone.
- **Search across all records** (WP-54): the search box finds records of every kind, by name first, and only what the person may read.
- **Bulk edit** (WP-55): change a field, move to a stage or delete, for the records chosen or all that match, with a list of those
  that could not and why.
- **Import that updates** (WP-56): rows find their record by a column such as a code, the changes are shown first, and all rows are
  saved or none. Excel files are read directly, and a list downloads as Excel.
- **Assigning** (WP-57, [ADR 0053](docs/adr/0053-records-assigned-to-people.md)): a field that names a person of the workspace. It gives no
  rights. "Me" in filters makes a view of everyone's own.
- WP-58 (ADR 0054): the bell and email now cover records assigned, moved and shared, reminders on date fields, failed workflows and a Notify people step. Each person turns kinds off.
- WP-59 (ADR 0055): a role can hide fields. The server leaves them out of every read and refuses to filter, sort, group or write by them; Settings > Roles chooses them.
- WP-61 (ADR 0057): the Builder makes stages with their conditions and roles, checks, numbering, starting and copied values, lines, and what can run out; Reports makes new reports.
- WP-62 (ADR 0058): a failed run is tried again from the step that failed, without repeating the finished ones, from Runs, the workflow's own runs and the run itself.

Needs human approval:

- **Tenant isolation:** the split of the database logins, and the list of what each may touch (`login-rights.ts`).
- WP-58: who is told what about records (ADR 0054), and the new table `ew.reminder_days`.
- WP-59: permissions. Fields hidden by role, and that workflow steps see every field (ADR 0055).

## Earlier session (2026-12-29): interfaces as packages, as a test

The owner asked for client pages that are not written into the app: React packages, published like modules and connectors,
matched to each client's own objects, customisable in look and logic. Built on `feat/interface-packages` as an end-to-end test
([ADR 0051](docs/adr/0051-interface-packages.md), [spec](docs/specs/interfaces.md)). The first sample, a drawn
building, was not what he wanted; he approved a design of two common screens, and those replaced it.

- **Packages:** `interfaces/listing` (listing and visits) and `interfaces/pos` (point of sale), written with
  `@ew/ui/interface-kit`. `ew-module interface pack` builds and signs, `publish` uploads, staff approve in the console.
- **Use:** Builder > Interfaces, then Edit screen: Data, Look and Logic.
- **Server:** `interfaces.send` saves a booking or an order with its lines and the stock together, at its own reading of prices
  and rules.
- **Tried live** with the production page policy: homes and meeting rooms on one package, a bakery with pictures and a hardware
  shop with codes on the other. Totals, change, stock and lines matched a separate count. The same time or last item was never
  given twice. Laptop, phone and dark.
- **A hostile package** could not read the app, call anything, get a photo of another record or save by itself. It was given one
  value that only a server rule needed. Closed, with a test.

Not in it: pages the public can open without signing in, more than 500 records, printing a receipt from the till, a module that
brings an interface along already matched.

Needs human approval:

- **Money:** discounts, charges and totals of a sale (`interface-rules.ts`, `interface-send.ts`).
- **Permissions:** rules act as the person. Someone who sells needs the right to change items, and so could change a price. A new
  staff right, `interfaces.review`, for owners and reviewers.
- **Sandbox:** other people's browser code runs in the app, in an isolated frame. An outside look before others publish.
- **Signing:** a third kind of signed package with the same keys.
- **Page policy and storage:** `infra/production/Caddyfile` leaves an interface's page to its own, stricter headers, which the
  container test checks. The storage bucket's CORS rule gains `GET`.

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
5. Found by WP-63 and not built: steps inside a path, "Find records" and "Repeat for each" have no screen in the workflow editor
   (only JSON); a workflow formula cannot read a linked record's fields; choices, dates and links in a step are typed as text; nothing
   leads a client to "Set up accounting" after installing Accounting; a list's search does not look in linked names; a year in a
   whole-number field shows as 2,026.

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
