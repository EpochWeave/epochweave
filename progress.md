# Progress

Last updated: 2026-12-29. Everything up to pull request #40 is on `main`.
Status of every package, with notes: [work-packages.json](work-packages.json).
Older session notes, with what each asked approval for: [docs/progress](docs/progress).

## Latest session (2026-12-29): interfaces as packages, as a test

The owner asked for client pages that are not written into the app: React packages, published like modules and connectors,
matched to each client's own objects, customisable in look and logic. Built on `feat/interface-packages` as an end-to-end test
([ADR 0051](docs/adr/0051-interface-packages.md), [spec](docs/specs/interfaces.md)); not merged. The first sample, a drawn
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

## Earlier session (2026-12-28): one look for every action

The owner found yellow, black and the client's colour side by side, and actions placed and drawn differently from page to
page. The rules are now in [apps/web/README.md](apps/web/README.md) and [libs/ui/tokens/README.md](libs/ui/tokens/README.md):

- **Colour:** every control has the workspace's colour, in light and dark: buttons, tabs, counts, chosen options, links, the
  focus ring, marks in the sidebar and the first chart colour. Yellow is only for a stage under way and what waits on
  someone. A colour too pale or too dark to read gets the nearest shade that can be, which a test holds for seven colours.
- **Without a colour of its own** a workspace has slate buttons and tabs; its next step was yellow before.
- **Place:** a page's actions are at the end of its title line, on a phone too.
- **One component:** `ActionGroup`, the main action with the rest in a menu. On a phone, sharing and documents are in that
  menu. Report downloads and printing, and deleting an object in the Builder, moved into it on every screen.
- **The workflow editor on a phone** ran off the screen; its steps now stand above their settings.

No server code, permissions, money or data changed. The staff console has the new focus ring, nothing else.

## Earlier session (2026-12-28): a laundry built as a client would have it

At the owner's request the platform was tried by building a real system on it, "Nguo Safi", from an empty workspace: price
list with bulk prices, orders by stage, payments, running costs, stock, profit by month, a receipt and a role for an
attendant. 9 objects, 77 fields and 17 calculations. Fields, calculations, the receipt and the role were made on the screens;
stage rules, numbering, filled-in prices, layouts, reports and workflows were one change set, as Build with AI would make,
because no screen makes them. It ran on the local stack with 86 orders, and every total matched a separate count.

Found and fixed:

- **Workflows failed on any record with a photo, file or structured field**, also without a condition: the formula engine
  refused the record. Formulas now get only what they can read.
- **A saved view with "more than" was read as "is"**, so "not fully paid" listed the orders that were paid. The filter bar now
  has more than, less than and after.
- **Stages and moves of a flow the workspace made came in the wrong order** on record pages. They follow the status
  field's choices, as the board does.
- **The highlighted move could be "Cancel"** while the next step still needed something. It now stays on the next step.
- **Roles could not be given access to lists that are not in the menu**, so nobody with a limited role could add lines.

Found, not fixed:

- The Builder has no screen for stage rules, numbering, prices taken from a linked record, or new reports.
- The counter screen cannot ask for the customer.
- A failed workflow run cannot be tried again from the screen.
- Starting values are filled in by the form only, not by an import or a workflow.
- The menu shows lists that a role may not read; they open empty.
- A report cannot subtract one list from another (costs from payments). A record per month does it instead.
- A chart by stage is in alphabetical order.

Needs human approval:

- **Permissions:** the roles screen offers more lists. What a role allows is enforced as before.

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
