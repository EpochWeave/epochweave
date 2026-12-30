# Progress

Last updated: 2026-12-30. Everything up to pull request #64 is on `main`.
Status of every package, with notes: [work-packages.json](work-packages.json).
Older session notes, with what each asked approval for: [docs/progress](docs/progress).

## Latest session (2026-12-30): a salon, end to end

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

## Earlier session (2026-12-30): before the first client

The owner asked for what the garage showed to be missing (WP-64). All of it is made of general blocks; nothing is made for one client.

- **Workflow editor:** the paths of "Choose a path" and the steps of "Repeat for each item" stand on the canvas and are edited there;
  "Find records" and "Stop with a message" have forms. Conditions, the trigger's too, are sentences, with a formula for what they
  cannot say. A value is typed as its field is. Data is picked by name, through links too. Publishing points at what is unfinished.
- **More to build workflows with**, after a comparison with how other products behave (their public guides only): create or update a
  record by one of its fields, delete a record, continue only if something holds, ask for information with a form of questions; an
  order for found records; a start on "created or updated" and on chosen fields only; a run on many chosen records, once for each or
  once for all (`many`); schedules in words; steps with names and marks, moved, copied and removed from their menu; `startedBy`.
- **Formulas follow links** ([ADR 0059](docs/adr/0059-workflow-formulas-follow-links.md)).
- **"Find records"** without a number to take stops the run when more than 100 match, where it went on with the first 100.
- **Search in a list** finds the names of linked records.
- **Get ready:** a workflow run by hand can be offered on every page while there are no records of an object (`whileNone`).
  "Set up accounting" is (accounting 0.8.0).
- **Whole numbers** can show their digits only (`plain`), for a year.
- **Fixed on the way:** after publishing, the editor could go back to an older draft; typed text such as 0712 became a number; a form's
  amount and yes-or-no questions could not be answered.

Needs human approval:

- **Permissions:** what formulas read through links (ADR 0059), and searching by linked names (`linksToSearch`, `record-repository.ts`).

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
