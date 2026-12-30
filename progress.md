# Progress

Last updated: 2026-12-31. Everything up to pull request #65 is on `main`.
Status of every package, with notes: [work-packages.json](work-packages.json).
Older session notes, with what each asked approval for: [docs/progress](docs/progress).

## Latest session (2026-12-31): what the salon still lacked

The owner asked for the four things that stood in the way of the salon, as settings any client can use (WP-69,
[ADR 0063](docs/adr/0063-checks-documents-and-reports-that-fit-the-work.md)):

- **Checks that depend:** a check can ask only when other fields hold something, such as a code only for one way of paying.
- **Documents** on paper and on a record's page list several kinds of linked records, each in its own table.
- **Reports and shared dashboards** can be kept to chosen roles.
- **"Add" on a linked list** opens over the record instead of leaving it.

The salon then got stock as stock, through the screens only: a product has an average cost, which a sale or a use copies on its day, and a
month counts that as its cost instead of what was bought. What was bought, less what was sold and used, came to what is on the shelves.
Found on the way and fixed for all: a field that starts to be copied left older records empty; its box now shows the value it will take; a
second tap no longer clears a choice that is needed; runs have the name of their workflow for everyone.

Still in the way: nothing stops selling more than is in stock; a new field is seen by every role until it is hidden.

Needs human approval:

- **Permissions:** who opens a report or a dashboard (ADR 0063, `opens.ts`).
- **Stored data:** records that have a newly copied field empty are filled, locked ones too, when the field or a calculation of the object
  is saved.

## Earlier session (2026-12-30): a salon, end to end

The owner asked for a beauty and barber shop to be set up as a new client would, only through the screens (WP-68). An owner and a front
desk ran it: 22 visits, 23 products, six attendants with their commission, costs and pay. Each total agreed with a sum made outside the
app, and the front desk was tried on every way to what is hidden from it. Nothing was made for this client; what stood in the way was
fixed for all:

- **A leak:** someone with hidden fields could read them in the runs of workflows they had set off
  ([ADR 0062](docs/adr/0062-what-workflows-change-and-show.md)).
- **Refused without a reason they could see:** the first change to a record that a workflow had just filled in.
- **Formulas:** one typed into an empty box, or after erasing the old one, was saved as plain text.
- **Import:** a column with several choices could not be read. The table of columns ran out of its panel.
- **Closed objects** were in the sidebar and opened as empty lists.
- **Blocks of a record page:** the lines, columns and totals of a table or document can be chosen. Only layouts of modules could do so.
- **Bar charts** left out names.

Still in the way: a document lists one kind of lines; a check of an object cannot depend on another field; reports cannot be kept to a
role, only their figures; "Add" on a linked list leaves the record.

Needs human approval:

- **Permissions:** what someone sees of a run, and when a change goes on top of a workflow's (ADR 0062); `closed` in `workspace.myAccess`.

## Earlier session (2026-12-30): sharing out and trying

What was left of the workflow work (WP-65, [ADR 0060](docs/adr/0060-sharing-out-and-trying-workflows.md)):

- **Share out:** a step that picks who is next, among a role or found records: in turn, whoever has the fewest, or by chance.
- **Try it:** the editor goes through a workflow before it is published, on a record that is chosen or the latest, and shows each step
  like a run. Nothing is saved or sent.
- **Forms** for "Add up records" and "Run code"; one total can be used as it is, without a repeat. A choice in a text is written by its
  label. Runs show people by name.

- **"Or" in filters** (WP-66): a filter in a list or saved view, and in "Find records", "Add up records" and "Share out", can let through
  what meets one of several conditions. Reports do not have it yet.
- **Speed** (WP-67, [ADR 0061](docs/adr/0061-indexes-for-lists-and-saving-many.md)): lists have indexes for their order, and changing
  many records is one save. With 200,000 records a list takes 8 ms instead of 146, and changing 100 asks the database 9 times instead
  of 1,603.

Needs human approval:

- **Stored data:** migration `0012_list_orders` adds indexes to every workspace's tables, which waits for writes while it runs.
- **Permissions:** bulk changes check rights for all records at once (`canRecords`), with the same questions as for one.
- **Permissions:** what a share step counts, and that a try reads with the rights of whoever tries it (`rehearsal.ts`).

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

1. Before the first client, by people: a host, legal texts, a security review by someone outside, trials of AI, M-Pesa, WhatsApp, SMS
   and email with real accounts (WP-31).
2. When clients ask: filters joined by "or" in reports, report emails on a schedule, teams with their commands and clean-up of shares when a
   person leaves, units on quantities, favourites.
3. Later: accounting dimensions, screens for calculation models and for scenarios, larger lists in interface packages and modules that
   bring one (WP-52), an analytics store for very large data (WP-28), rate limits shared by several API processes, offline (WP-25).
4. In workflows: a form for module steps, which are still JSON; following links inside functions; totals and checks of the Builder in a
   try.

## Open problems

- Speed with much data: sorting by text or a linked name and searching read the whole table; imports write row by row; old events,
  workflow runs and notifications are never cleaned up; a worker runs workflows one after another.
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
