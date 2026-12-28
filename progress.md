# Progress

Last updated: 2026-12-28. Everything up to pull request #32 is on `main`.
Status of every package, with notes: [work-packages.json](work-packages.json).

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

## Earlier session (2026-12-27, late night): WP-50, works on a phone, and a redesign

docs/specs/WP-50-phone.md. Every screen a client uses fits at 360 and 390 px, with controls of 44 px under
a finger. Lists and tables become cards. At the owner's request the screens of WP-46 to WP-49 were redrawn
too: a document shows its page beside the form, a calculated field its worked example, sample data what it
makes, photos as tiles.

- **Found while testing, and fixed:** on a phone nobody could sign out, open their profile or see
  notifications; a date changed in place could not be saved; a record's last action was off the screen; a
  photo could stay blank for minutes after it was added, because a read that began before the save was kept
  (this could happen on any screen, on a computer too).
- Browser tests at phone size (`pnpm nx run web:e2e`): 9 journeys against the API, the worker, Postgres,
  OpenFGA and file storage. A new CI job runs them; it has not run yet (CI is blocked, see WP-45).
- Measured on a slow connection and processor: first visit 3.2 s, sign in to the first list 2.0 s, open a
  record 0.6 s. First load of the web app 450.4 to 453.1 KB (+0.6 %). No load test: record reads and writes
  were not touched.
- Not done: a look on real phones, above all Safari on an iPhone; search across all records (Find goes to
  pages, and each list searches itself).

Nothing here needs approval as a sensitive change. `documents.page` gives the same text as the PDF, to the
same people as `documents.preview`.

## Earlier session (2026-12-27, night): WP-49, calculations without code

ADR 0048, docs/specs/WP-49-calculations.md. In the Builder, **New calculated field** takes a formula over a
record's fields and over sums and counts of the records that link to it. The existing engine works it out.

- The editor offers fields, sums and functions, says mistakes in plain words with a fix to click, and
  shows the result for a real record before saving. Circles are refused by the names of their fields.
- Totals follow across any number of links: a line changes its invoice, which changes the customer.
- Existing records are worked out by the worker, 50 at a time, with progress in the Builder; it goes on
  after a stop, starts no workflows, and leaves what a locked record already says.
- **Found while testing, and fixed:** a save whose total could not be worked out was refused but stayed
  stored; a save and its totals now commit together. An import updated only the first record its rows
  linked to by a plain link. A restored record kept the total from before it was deleted.
- Checks: 19 integration tests on Postgres (among them six simultaneous lines, payments moved both ways at
  once, a forced deadlock, another workspace out of reach), 36 unit tests, 7 in the web app; the three
  examples built by hand in a browser as Vincent, and seen as a client at 390 px. Load test against
  WP-48, two rounds: p95 within 5 % either way. On this two-core machine neither version meets the
  targets (reads about 410 ms, writes about 570 ms at 40 users); measure again on the real server.
- Measured: beside 120,000 lines, saving one with its totals takes 55 ms, and existing records are worked
  out at about 110 a second. New queries use indexes. First load of the web app +0.2 %.
- Not done: fields of a linked record inside a formula (the customer's discount), and today's date.

Needs human approval:

- **Money:** totals across links, rounding to two decimals by default, background recalculation, and that
  locked records keep their values.
- **Change pipeline:** a commit can ask for recalculation, and circles are refused.
- **Tenant isolation:** the new table `ew.recalculations`.
- **Every save of a record** now runs in one transaction with what follows from it, with a retry after a
  deadlock.

## Earlier session (2026-12-27, late): WP-48, branded documents

ADR 0047, docs/specs/WP-48-documents.md. A record becomes a PDF with the business's logo, from a layout
that is data. People write layouts in the Builder, download the PDF from a record, and attach it to an
email in a workflow.

- pdfmake was chosen after measuring three renderers (licence, size, speed and memory in the ADR).
- The PDF prints stored values with the same formatting code as the screen, and adds nothing up. An
  amount with more digits than its currency is now shown whole everywhere; it was rounded before.
- A document is whole or refused: never a line left out because its reader may not see it.
- **Found while testing as a client, and fixed:** members got only objects, fields, views and stages, so
  the page layouts, sidebar, screens and reports made for them were not used, and calculated fields
  looked editable. They now get those, and still no formulas or workflow steps.
- Checks: 9 integration tests that read the PDFs back, 5 of the drawing, 3 in the web app; a document in
  the production smoke test; walked in a browser as Vincent and as a client at 390 px. First load of
  the web app +0.3 %. No load test: record reads and writes were not touched.
- Not done: Arabic, Chinese and emoji (they need another font).

Needs human approval:

- **Permissions:** who may read a record may make its documents; members see layouts, the sidebar,
  screens, reports, documents, the names of calculated fields and of workflows started by hand.
- **Change pipeline:** a new component type, checked like the others.
- **Money:** amounts on documents, and amounts with extra digits shown without rounding.

## Earlier session (2026-12-27, night): WP-47, files and photos

ADR 0046, docs/specs/WP-47-files.md. Two field types, `file` and `image`, hold several files each. The
browser sends them straight to private S3-compatible storage; the worker writes every picture again
without its location and makes a preview.

- On a phone a photo field opens the camera, shows progress and goes on by itself after a dropped
  connection. Walked in a browser as Vincent and as a client at 390 px, with a 4.7 MB photo and two drops.
- Files follow their record: its permissions, deletion and restore, workspace deletion, sandbox copies,
  sample data, a ZIP export, and the nightly backup. A restore brings back files deleted since.
- Found while testing and fixed: the ZIP export never ended when a picture had changed size; five
  seconds without storage would have marked waiting photos as unreadable; the restore drill now
  covers files.
- Checks: 19 integration tests against a real S3 server (SeaweedFS 4.05); the production bundles
  behind Caddy pass every check in `smoke.mjs`, including a deleted file coming back. Load test
  against WP-46, same machine, two rounds: p95 lower by 8 to 18 % (noise; nothing slower). First load
  of the web app 443 KB to 448 KB compressed (+1.1 %). Query plans at 200,000 files use indexes.
- Not checked: the real provider (no account exists yet); the containers (CI is blocked, see WP-45).
- Follow-ups: verify the email address of invited accounts before clients can invite people
  themselves; no virus scan of documents (in go-live's open risks).

Needs human approval:

- **Tenant isolation:** `ew.files` and `ew.file_removals`, and that every storage key starts with the
  workspace's id. The worker deletes from storage by prefix.
- **Permissions:** signed links work for anyone who has them for 5 to 10 minutes.
- **Sandbox:** copying a workspace with its records now copies their files.
- **Backups:** the backup container can read, and the restore write, the bucket of files.

## Earlier session (2026-12-27, evening): WP-46, sample data

ADR 0045, docs/specs/WP-46-sample-data.md. A module or workspace describes demo records as a `sample`
component; Settings > Sample data loads, resets and removes them with one action each, and every page
says when they are there.

- Loading runs the normal commands as the person who asked, in one transaction, in the worker. It
  writes no events, so no workflow, message or webhook starts. A refused element leaves nothing and
  is named.
- Removing takes only what was loaded. When a record someone entered is linked with a sample record,
  nothing happens until they decide: change the link, or keep the sample records in use.
- Found on the way and fixed: every command read the workspace's whole setup from the database, even
  when the cached copy was current; it now reads the version first. Relation columns had no index.
- Measured here with the development engine: 410 records load in 17 s (23 s before the fix above) and
  are removed in 0.05 s; the preview takes about 40 ms beside 120,000 invoices, by index. Load test
  against the WP-45 branch on the same machine: p95 within 1 to 3 % for reads and writes. Both
  branches are slower on this 2-core machine than the recorded baseline.
- Not done: no screen to write a sample by hand (it is written in a module or a change set).

Needs human approval:

- **Tenant isolation:** joined transactions (`TenantDatabase.joined`), two new tenant tables, and the
  runtime login may now delete rows of `ew.sequences`, so numbers start again after a demo.
- **Permissions:** sample data may make status changes that are limited to certain roles.
- **Change pipeline and storage:** a new component type, and an index added to every relation column
  with a workspace's next change.

## Earlier session (2026-12-27, afternoon): merges, and WP-45 up to the container check

- **Merges, approved by the owner in his Phase 1 brief** (these three pull requests only, with the
  changes they list under "Needs human approval"): #23 into `main` (CI green after), then #24 with
  its base changed to `main` (diff only WP-44, CI green on its commit). #25 follows when WP-45 is
  complete and its CI passes.
- **Baseline** on 202c210 plus WP-45: every typecheck, lint and test task passes (147), and
  `pnpm check`. Run natively with Postgres 16, OpenFGA 1.23.1 and the development engine: Docker Hub
  and the wasm32 target cannot be reached from this session. CI uses Postgres 17 and WebAssembly.
- **Added:** `infra/production/smoke.sh` with its checks in `smoke.mjs`, run on every pull request by
  `.github/workflows/images.yml` (read-only permission, secrets made during the run), and
  `infra/production/restore.sh`, one command to restore a backup and switch to it.
- **Found and fixed:**
  - The stack did not start with `METRICS_TOKEN` empty, which the settings file calls optional.
  - The console never became healthy with `CONSOLE_ALLOWED_IPS` set: its own health check was refused.
  - A backup restored onto a new server had no permissions, so nobody could open anything. A restore
    now queues every permission change again and the worker rebuilds the permission store.
  - Postgres could report healthy during its first setup, before the databases existed.
- **Proved natively** against the production bundles behind Caddy: every check in `smoke.mjs`,
  including the restore into an empty permission store.
- **Not met yet:** CI building the images and running the smoke test. GitHub refuses to start any CI
  job since 16:22 Nairobi time ("recent account payments have failed or your spending limit needs
  to be increased"). The same block stopped the CI run on `main` after #24; `main` is identical to
  the commit of #24 that passed.

Needs human approval: nothing new for WP-45 beyond what the brief approved. The restore change is
part of the approved backup work.

## Earlier session (2026-12-27): WP-45, ready to host (partial)

ADR 0044. One server with Docker Compose: `infra/production/` holds the Dockerfile (server, proxy
and backup images), the compose file, the Caddyfile, the database setup script and the settings
template. Guides: docs/operations/hosting.md and go-live.md (checklist, open risks, cost).

- Found and fixed: production could not load modules (the registry imported TypeScript). The image
  now builds each module to `src/module.mjs`, used only when the source is absent; test modules are
  left out.
- Found and fixed in the docs: backups must run as the database superuser (workspace tables force
  row-level security); the scripts said "owner login", which only worked because CI's owner is a
  superuser.
- Proved locally: the built bundles start in production mode from the image's layout; Accounting
  installs from its built file (260 components); a fresh database migrates with an owner that is
  not a superuser; the database setup script makes the logins (passwords with quotes and spaces);
  the nightly backup job writes a checked backup, prunes old ones and reports start, success and
  failure; a real backup file restored into a fresh database matches the original, and the API
  signed in to the restored workspace; the content security policy blocks nothing on nine pages.
- Cost: Hetzner CPX22 (2 vCPUs, 4 GB) at €16.99 a month, free mail, alert and off-site tiers at
  first, a `.co.ke` domain at about $1 a month (prices checked 2026-12-26).
- Not done: the images have not been built or started as containers. Docker Hub is blocked in this
  session, and adding the CI smoke test (`infra/production/smoke.sh` and a workflow) was blocked by
  auto mode and needs the owner's approval.

Needs human approval: the CI workflow that builds the images and runs the smoke test; changes to
backups and database logins (who can read every workspace).

## Earlier session (2026-12-27): WP-44, the delivery path

Walked the whole journey in a browser as Vincent and as a client, with sign-up on and then off
(docs/specs/WP-44-delivery-path.md).

- Worked already: building in the Builder, records, a sandbox with a change promoted, invitation
  links, the owner's export.
- Fixed blockers:
  - An invited person without an account had to make a workspace of their own to join, and could
    not join at all with sign-up off. The invitation page now shows the workspace and the invited
    address and joins with a name and password (`GET /v1/auth/invitations/:token`,
    `POST /v1/auth/invitations/join`), whatever the `signups` switch says.
  - Nobody could open another workspace or make a new one from the app. The workspace menu now
    lists your other workspaces and, for owners, **New workspace**.
  - With sign-up off, sign-in still offered "Create a workspace"; it now points to the invitation.
- A **Client** starter role (records only, no capabilities), and setup shown only to people whose
  role changes it: Builder, Build with AI and the assistant need `manageMetadata`; Settings pages
  follow their capability; the Builder and Build with AI by address explain instead.
- docs/operations/client-delivery.md: the checklist from first call to handover.
- Tests: API (join with sign-up off and its refusals), web (7 new), authz (starter roles now include
  Client). Browser walk: every step passes (screenshots kept locally).
- Not done: existing workspaces do not get the Client role by themselves (add it in Settings >
  Roles); sandboxes appear in the workspace list like any workspace; the export file name uses the
  UTC date.

Needs human approval: a new way to create a login (from an invitation, with sign-up off), and
which screens each role sees (the server's permission checks are unchanged).

## Earlier session (2026-12-26, night): change of direction (ADR 0043)

The owner's brief turns EpochWeave into his private tool for building and handing over client
systems. Phase 1 is WP-44 to WP-51, in order, one per pull request; then stop and report.

- Baseline on `main` (3c07f3d): `pnpm gates` green, 50 projects (typecheck, lint, test), run with the
  development engine (`EW_ENGINE_DEV_CLI`) because the wasm32 target cannot be installed here; CI
  builds the WebAssembly engine.
- The brief's findings checked against the code, all still true: no Dockerfiles or production
  deployment files (`infra/` holds only local services); `FIELD_TYPES` has no file or image type;
  no sample data; report "PDF" is `window.print()`; the Builder cannot make a field calculated
  (calculated fields exist only as calculation models in module code, ADR 0019).
- ADR 0043 records the direction, the frozen areas and Phase 2. WP-44 to WP-51 added; WP-25 and
  WP-36 deferred. WP-36 is an open risk on the go-live list (`docs/operations/launch-criteria.md`)
  for the owner to decide before real client data goes in. AGENTS.md points to ADR 0043.

## Earlier session (2026-12-26, late afternoon): workspace connectors switch, for everyone or one client

The owner asked to check that workspaces can write connectors of their own, kept to that
workspace and out of the marketplace, behind a console switch for everyone or one client.

- Checked end to end in the browser: with the switch off, a workspace has no Connectors page and
  the server refuses saves; turned on for one client in the console, that workspace writes its own
  connector; another workspace, the console's list and the marketplace do not see it.
- Fixed: once staff had turned the switch on for everyone and off again, turning it on for one
  client did nothing (an explicit platform "off" beat every workspace). Opt-in switches now let a
  workspace's own setting win either way; switches that start on keep the platform "off" as a
  kill switch.
- Console: a client's menu can now turn their connectors off while everyone else has them; the
  switches page says "On, except below", and turning an opt-in switch off for everyone says that
  clients turned on one by one keep it. The workspace's page labels its own connectors "Only in
  this workspace".
- Tests: server (the whole rule, including platform on then off), console (off for one client and
  back), and the browser walk.

## Earlier session (2026-12-26, afternoon): connector library in the console (ADR 0042)

The owner asked for common connectors in the console, not published, with credentials set later.

- 28 definitions in `connectors/library/`: Africa's Talking, Airtable, Asana, Discord, Flutterwave, GitHub, Gmail, Google Calendar, Google Drive, Google Sheets, HubSpot, Jira, M-Pesa, Mailchimp, Microsoft Teams, Notion, Outlook, Paystack, QuickBooks Online, SendGrid, Shopify, Slack, Stripe, Telegram, Trello, Twilio, WhatsApp Business, Zoom. Each has groups,
  permissions (OAuth scopes where it signs in), a test request where the service has a cheap one,
  and triggers where the service can be polled or sends webhooks.
- admin-api adds them to the console as drafts when it starts (`CONNECTOR_LIBRARY_DIR`), once per
  key (`ew.registry_library_seeded`). A draft staff delete is not added again, an edited one is left
  alone, and an untouched one follows its file when the file changes. Nothing is published.
- OAuth apps (Slack, Google, Microsoft, QuickBooks) are set in each connector's Sign-in app tab;
  the others take keys or tokens a workspace enters when it connects.
- Real logos: each connector shows its service's own SVG logo (`connectors/library/logos/`, 46 KB
  for all 28), built into the definition when the console adds it, so nothing loads from outside.
  Sources are in `logos/SOURCES.md`; the library test refuses logos with scripts, outside
  references or over 20 KB.
- Not yet run against the real services: written from their public API documentation, so each
  needs a test in the console with real credentials before publishing. Raw request bodies are not
  supported, so file uploads (Drive) are left out.
- Tests: every library file checks (unit); seeding once, deleted and edited drafts left alone,
  untouched ones refreshed (integration). The seeding logic was also run against Postgres here; the
  full platform suites need the kernel build, which runs in CI.

## Earlier session (2026-12-26, early afternoon): workflow run inspector (ADR 0041)

The owner asked for runs debugged the way the reference CRM does: a run shown with successful
steps green, failed red, pending yellow, and each step's input and output.

- The journal keeps each step's input (its settings with formulas worked out, recorded before it
  acts, capped at 64 KB), its error (code, message, details) and when it started. The step that
  ends a run in failure gets a `failed` entry, also when retries run out (that error now names the
  step too). `workflows.run` returns the workflow as it ran.
- The run view: choosing a run (Runs tab, Test run, the runs page, or `?run=` in the address) draws
  the run's own copy of the workflow, read-only, each step green, red, yellow or grey, with a bar
  saying when it ran and how it ended. A step opens on This run with Step, Input (what it was given,
  then what it could use: the trigger and earlier outputs) and Output (what it gave, or the error).
  Blocks list the steps inside them, each loop pass on its own. Live runs refresh every two
  seconds and move to the failed step when one fails.
- Tests: server (inputs, timing and the failed step's input and error) and web (the run view).
  Checked in the browser with a run that waits and then fails.

## Earlier session (2026-12-26, midday): workflow editor actions and autosave

The owner asked to remove JSON editing from the workflow editor and give it proper actions: save
with autosave, publish, deactivate and the rest, in a button with a menu.

- Drafts are saved on the server (`ew.workflow_drafts`, one per workflow per workspace, under
  RLS) with `workflows.draft`, `workflows.saveDraft`, `workflows.discardDraft` and
  `workflows.drafts` (manage metadata). They used to live in one browser.
- The editor saves a second after each change, with Ctrl+S, and when you leave. The header says
  "Unsaved changes", "Saving…", "Draft saved 11:20", "Published" or "Not saved: try again". A new
  workflow gets its id from its name on the first save. Being on or off is live state, never part
  of a draft.
- Actions: Publish, with a menu for Save now, Discard changes, Turn off or on, Duplicate (a new
  draft), Remove workflow, and Delete draft for one never published. "Edit as JSON" is gone.
  Test run asks you to publish first.
- The workflow list shows "Unpublished changes" and a "Not published yet" list of new drafts.
- Tests: drafts on Postgres (save, read, list, discard, isolation, refusals) 2; web editor 3
  (autosave and keeping drafts, Ctrl+S, publish drops the draft, turn off, a new workflow's id,
  the list, duplicate). Checked in the browser.

## Earlier session (2026-12-26, afternoon): connector steps like n8n's nodes (WP-42)

The owner asked for connectors used the way n8n uses nodes: listed in a side panel with logos,
triggers and actions, grouped by domain (Message: send, read, delete; Call: start, end), searchable,
and each workflow step keeping the version it was made with. Decisions in ADR 0040.

- Definitions gain `groups` (key, name, description) and a `group` on each action and trigger,
  checked like every other reference. Importing an API description makes one group per tag.
- The workflow editor's "+" and the trigger's Change open the step panel: search, built-in steps by
  purpose (records, people, logic and timing, AI and email, web) or built-in triggers, and apps with
  logos (connected ones first). An app shows its triggers, then its actions by group. Search finds
  "send message" as App › Message › Send. Apps not yet connected can still be picked; the step
  then offers to connect them.
- A `connectorAction` step and a `connector` trigger record `connector` and `version`. Runs, polls
  and deliveries use that version (pulled ones too); `workflows.save` fills it in when missing.
  Connections no longer hold a version; `connections.upgrade` is gone, `connections.pin` gives the
  version a new step records, and `connectors.get` reads an older version.
- The step shows its app, logo and version; with a newer one, "Update this step" lists new and
  dropped inputs and results, keeps the values that still apply and says what to fill in. The
  canvas shows "App: Action" with the version, and the workflow list marks "steps to update".
- Published definitions are read with today's defaults, so ones signed before groups existed work.
- Tests: groups in the check and the import; registry suite (a saved step keeps 1.0.0 after 1.1.0
  and after a pull, new steps and direct use get the newest); web (panel, grouping, search, adding
  on the newest version, triggers from the panel, keeping and updating a step, the list flag). A
  browser walk (console import and publish, connect, add a step from the panel, publish 1.1.0, the
  list flag and the update) passes with no console errors. All gates pass.

Needs human approval: none beyond WP-41's; runs now read older published versions by the step's
pin (the same signed packages).

## Earlier session (2026-12-26, later): connectors published in the console (WP-41)

The owner (2026-12-26): staff create, configure and test connectors before they reach the
marketplace; developers publish connectors like modules and staff approve; everyday users only
connect; self-hosted installs need the same on their side; workspace custom connectors are not a
priority. Decisions in ADR 0039; guide in [docs/connectors.md](docs/connectors.md).

- The connector registry (`ew.registry_connectors`, `ew.registry_connector_versions`,
  `ew.connector_oauth_apps`): signed `ewconn/1` packages on the same Ed25519 helpers as modules
  (now generic). Staff drafts and developer uploads; a version is published or approved only after
  a passing console test of that exact digest; the registry signs it; reject and pull (with a
  code) as for modules. A pulled version keeps working for connections on it.
- Tests run through a new `ConnectorEngine.trial` (no storage, through the network guard) with
  values typed for that test; only the result and the tester are kept. A refused typed token is
  said as such.
- OAuth apps are set in the console and sealed; the environment variable stays as a fallback.
- Connections pin the version they were made with (`config.version`); `connections.upgrade` moves
  them to the newest published one.
- Workspace connectors sit behind the new `workspaceConnectors` switch, off by default; switches
  gained defaults and per-workspace "on" overrides. `connectors.custom` tells the web app.
- Staff capability `connectors.manage` (owner, reviewer). Console API `v1/connectors/*`; developer
  upload `POST /v1/registry/connectors`; `ew-module connector validate|test|pack|publish`.
- Console: Connectors list (all, waiting, drafts), a connector page (definition with live check,
  import, connector files, test, versions, sign-in app), the switch's "on for" list and a client's
  "Let them write their own connectors". Workspace: "By EpochWeave" or the publisher in the
  catalog, featured first; "Update available" with Update; Settings > Connectors only where
  allowed. The console API may test local services when `ALLOW_PRIVATE_NETWORKS=true`
  (development only, refused in production).
- Tests: registry and console on Postgres 8; console API 1; developer upload over HTTP 1; CLI 3;
  console web 1; workspace web 2. A browser walk (console import, failed and passing tests,
  publish, sign-in app; a new workspace connects with one click and signs in; 1.1.0 published and
  offered as an update) passes with no console errors. All gates pass.

Needs human approval: the registry signing connector versions; sealed OAuth app secrets and who
reads them (the API process opens them to sign people in); the new staff capability; the switch
default (off); trial requests the console makes to services with typed credentials.

## Earlier session (2026-12-26): connectors (WP-40)

The owner asked for the block that services are described with, not individual connectors:
connectors as JSON (or "whichever way you figure it out"), details and logos, people entering
their own details and testing them, APIs converted into connectors, actions usable in workflows
and by the assistant, and permissions people choose. Security reviews by providers wait until
there is money (owner, 2026-12-26). Decisions in ADR 0038; spec in
[docs/specs/connectors.md](docs/specs/connectors.md).

- A connector is one JSON definition (`connectorDefinitionSchema`, `@ew/shared/contracts`):
  details, logo (data URL or https), accent, environments (such as Sandbox and Production), the
  fields people enter (secrets sealed), sign-in (none, API key, bearer, basic, OAuth 2 with PKCE or
  client credentials, token exchange as mobile-money APIs use), permissions with descriptions and
  OAuth scopes, actions (inputs, `vars`, request, output fields, pages, error message path),
  triggers (poll, or webhook with event filter, signature check and challenge reply) and a test.
  Not a module: platform connectors are JSON files in `connectors/` (none yet); workspaces write or
  import their own (`ew.connectors`).
- Values are `{{ expression }}` templates: paths, `+`, `??` and fixed functions (base64, dates in a
  time zone, encoding, uuid). No code runs. `connectors.check` reads every template and refuses
  unknown names with their place, so a typo is an error before anything runs.
- `connectors.import` turns OpenAPI 3 or Swagger 2 (JSON or YAML, pasted or from an address through
  the network guard) into a draft: sign-in and permissions from security schemes, one action per
  operation, inputs from parameters and the JSON body, typed outputs from the success answer. An
  API without an https server asks for the server address when connecting.
- Connections of kind `connector` keep the fields, environment and chosen permissions; secrets and
  tokens are sealed (tokens in their own column, refreshed under a row lock, once more after a
  401). OAuth sign-in returns to the web app (`/oauth/callback`), which finishes with
  `connections.finishSignIn`; the state is one-time, ten minutes, and bound to the workspace,
  connection and person. Platform OAuth apps come only from `CONNECTOR_OAUTH_APPS`.
- Use: the `connectorAction` workflow step (typed outputs, idempotency key, carry on or stop on
  errors), the `connector` trigger (polled by the worker's connector-poll job, the first poll only
  remembers what is there; or received at `/v1/hooks/connectors/<workspace>/<token>`, repeats
  ignored), and an `aiAgent` step that writes text with the workspace's model. The assistant reads
  with `connections.read`, proposes `connections.act` (its card is titled by the action through a
  new command `preview` hook, red when destructive) and can propose a whole workflow with
  `workflows.save` (`workflows.schema` explains the shape). Running actions directly needs the new
  `useConnections` capability (Member has it; managers of connections too).
- Web: Settings > Connections has a searchable catalog, a connect form generated from the connector
  (environment, fields, secrets, permissions, own OAuth app with the return address), sign-in
  status and a removal check. Settings > Connectors lists the workspace's connectors and edits one:
  details with logo and colour, connecting, actions with Try, triggers, and the definition as JSON
  checked as you type; import from an address or pasted text with an operation picker. The workflow
  editor has "Use a connection", "Write text with AI" and the connector trigger with its address.
- Also fixed: the API and worker now pass `WEB_URL` to the platform, so links in notification
  emails point at the real web app (they used the development address).
- Tests: definitions, templates and requests 11; import 4; runtime on Postgres with a fake service
  23 (token exchange, OAuth with PKCE, state, refresh and 401 retry, permissions, pages, triggers,
  isolation); platform 8 (import, connections, cards, an AI summary posted by a workflow, poll and
  webhook triggers, isolation); API 1 (deliveries over HTTP, form bodies); web 3. A browser walk
  against a stand-in chat service (import from its address, edit the definition, connect with OAuth
  and sign in, test, try an action, a workflow that posts) passes with no errors.

Needs human approval: sealed secrets and tokens and their refresh; OAuth state handling; the new
`useConnections` capability and its OpenFGA relation; outbound requests built from templates (they
go through the same network guard); the webhook address as a bearer secret.

## Earlier session (2026-12-25): the assistant (WP-39)

The owner asked for "one assistant, not modes", implemented all the way. Decisions in ADR 0037;
spec in [docs/specs/assistant.md](docs/specs/assistant.md).

- A panel on every page (the sparkle on the sidebar, and the phone header), for every member. Ask
  about the workspace and it answers from what it reads, as you, so it sees what you can see. The
  page on screen (object, record, report) goes with each question.
- Every command now says whether the assistant may use it (`ai`, required) and whether it deletes or
  takes away (`destructive`). Access, secrets, AI and workspace settings, sandboxes and setup changes
  are `ai: false`. Reads run when it asks; a change it asks for is kept as a proposed action (input
  checked, 15 minutes) and runs once, as you, only when you tap Confirm (`assistant.confirm`).
  Destructive cards are red, name every record and warn it may not be undone. A parity check fails
  a deleting command offered to the assistant without the mark.
- Answers link to records only when their id was in what it read, can carry a small table, and say
  what it looked at. At most 8 steps per question; results it reads are cut to a fixed size.
- Ask for a setup change and, for people who manage the setup, it drafts one with the composer
  (`composer.draft`, reusing what exists, plus `composer.suggestModules`) as a proposal. "Review in
  Build with AI" opens it in the studio, where it is checked, tested and applied. Others are told
  who can make the change.
- Build with AI is now the onboarding studio (chat, suggested setup, full details, check, Apply);
  the old step-by-step page and its editors are gone (manual editing stays in the Builder).
- Conversations are private to each person in each workspace (`ew.assistant_threads`), listed,
  reopened, continued and deleted from the panel; the newest 100 messages are kept.
- The model loop uses the gateway's structured answers (look up a command's input, run one, answer,
  propose), so it works with every provider and the test fake without provider tool calling.
- Tests: API 5 (reading as the person and not more; changes proposed, confirmed once, refused to
  others, cancelled and expired; destructive cards naming records and running with the person's
  access; failures and the step limit; setup proposals by permission; private conversations),
  parity rule 1, web 5 plus the rewritten Build with AI test. A browser walk with a stand-in model
  (ask on a record page, follow-up, history, add a delivery by confirming, delete it from a red card,
  propose a setup change, review and apply in Build with AI) passes with no errors.

Approved by the owner 2026-12-26 except the commands; reworked to the `ai` flag with confirmed
changes as asked. Needs human approval: the `ai` and `destructive` marks on every command.

## Earlier session (2026-12-25): workspace start (WP-38)

The owner asked for the "Workspace start, approvals and dashboards plan" end to end. Decisions in
ADR 0036; spec in [docs/specs/workspace-start.md](docs/specs/workspace-start.md). Mobile offline
(WP-25) is parked; dashboards replace the ClickHouse plan of WP-28.

- No Home page. The default sidebar is objects, screens, reports and shared dashboards, then
  Approvals, Reports and Workflow runs; saved sidebars gain them at the end, old `home` entries are
  not drawn and `inbox` entries open Approvals. Opening a workspace goes to its start page
  (Settings > Start page, one for everyone), else the first sidebar entry.
  `/` opens the workspace used last on the device.
- Onboarding at `/w/<id>/setup`, owners only, every step skippable: name and logo, country
  (suggests time zone, week start and formats), money (base currency with the lock warning, other
  currencies), then one path. The assistant studio has a tall chat, the suggested setup (records,
  rules and the catalog modules that cover them, from `composer.suggestModules`, no AI) and the
  selected record or module in full; applying installs the modules and builds the blueprint in one
  change set. The catalog path shows what each module adds (`modules.contents`). A checklist card
  stays on the start page for owners until done or hidden.
- Approvals: a page with Waiting on me, Forms, Asked by me and Decided, and a decide panel; each
  approval says what record it is about and who asked. Records show the approvals on them: decide
  there, or see who it waits on. A badge counts what waits on you. Notifications under a bell for
  approvals given to you and decisions on what you asked for, emailed unless turned off in the
  profile.
- Dashboards: pin any report block to a personal or shared dashboard; a dashboard runs like a
  report for one period. Where each block came from shows only in edit mode, where blocks move,
  resize and go. A Reports page lists reports and dashboards.
- Fixed on the way: generated tests now fill the required fields of an object a blueprint builds
  on (a reused contact needs its name).
- Tests: integration 8 (setup, start pages, approvals and notifications, module contents,
  dashboards), API 1 (composer with modules), web 19, scenario generation 1. A browser walk from
  sign-up through onboarding with a stand-in model, an approval from a second person, the bell,
  deciding on the record, pinning and editing a dashboard and the start page passes with no errors.

Needs human approval: who is notified and who may answer approvals, the owner checks on setup,
shared dashboard permissions, and the three new tables (`ew.workspace_setup`, `ew.notifications`,
`ew.personal_dashboards`) with row-level security.

## Earlier session (2026-12-25): data access and worker clean-up (WP-37)

The owner asked for the "Data access and worker clean-up plan" end to end. Decisions in ADR 0035.

- Kysely (MIT) for the platform's own tables, with types generated from the migrations
  (`pnpm db:types`; CI fails when they are stale). Customer tables, schema changes and migrations
  stay generated SQL.
- `TenantDatabase.tx`, `appTx` and `ownerTx` give a typed builder and the raw client on one
  transaction, with the workspace set for row-level security; `kyselyOn` shares an open one.
- Converted: staff accounts, action log and support grants; identity (split from one 900-line
  service into sessions, accounts, memberships, agents, password reset, two-factor and single
  sign-on behind the same facade); access control and its OpenFGA queue; settings, rate limits,
  preferences, sign-on state, events, connections, AI store, metadata store, exchange rates,
  personal views; console, accounts, registry, sandboxes, switches, notices, health, lifecycle;
  the workflow engine and triggers (leases with SKIP LOCKED kept).
- The worker runs as a Nest application context: one provider per job, started on boot, stopped
  after the run in progress, pools closed last. The workspace purge job now stops on shutdown too
  (the old entry point forgot it).
- Lint refuses SQL text in `.query('…')` outside the schema and record code.
- Tests: typed transactions and row-level security 5, worker lifecycle 1; every existing test passes
  unchanged. Load after the change on 2 cores: 343 requests a second at 10 users (baseline 246),
  391 at 40, no errors.

Needs human approval: the row-level security helpers (`tx`, `kyselyOn`), the permission queue and
staff log on the new builder.

## Earlier session (2026-12-25): operator console part B (WP-35)

Decisions in ADR 0034; spec updated in [docs/specs/operator-console.md](docs/specs/operator-console.md).

- Customer accounts in the console: find by email, name or id. Support and owners sign a person out
  everywhere, email them a reset link they never see, and reset two-factor with a fresh code.
  Operations and owners lock and unlock accounts (locking takes a fresh code).
- Ownership changes: a staff owner makes a member owner when no owner can (fresh code, optional
  demotion of the other owners, every owner emailed, permissions follow in the same transaction).
- Platform switches: sign-up (password and first-time single sign-on), the AI composer (also per
  workspace) and module publishing. Turning one off for everyone takes a fresh code. A command
  gate refuses commands whose switch is off with `FEATURE_OFF`.
- Notices: staff publish them with a start and end; every signed-in customer sees them and can close them.
- Health: events, dead deliveries, failed runs, permission queue, workspaces suspended, being
  deleted and deleted, database, rates.
- Workspace end of life: owners export everything as JSON (streamed, owners only, not agents), or
  delete the workspace by typing its name. That starts a 30-day wait: every owner is emailed,
  everyone sees a banner, and any owner can keep it. The worker then deletes it with its sandboxes.
  The staff log keeps its entries and a name-only tombstone.
- Tests: part B services 10 on real Postgres and OpenFGA, console API 1, customer API 2, web 2,
  console web 2. In the browser: notice published and shown, AI turned off for a workspace, owner
  change dialog, an account page, deletion asked and kept, and an export of 12 objects and 34
  records downloaded.
- Least-privilege database logins became WP-36.

Needs human approval: account actions, ownership changes, switches, deletion and export.

## Earlier session (2026-12-25): operations (WP-31, part B)

Decisions in ADR 0033; how to run it in [docs/operations/runbook.md](docs/operations/runbook.md).

- Metrics: `@ew/runtime/observability` (Prometheus text, no client library). The API counts requests
  and latency by route template and reports pool gauges at `/metrics` behind `METRICS_TOKEN`, and
  writes one access log line per request. The worker serves `/health/live`, `/health/ready` (relay
  keeps finishing rounds) and `/metrics` on `HEALTH_PORT`, with relay counts, outbox backlog and
  age, task errors and last successes.
- Backups: `tools/ops/backup.sh` and `restore.sh` (checksummed, all-or-nothing restore). A restore
  drill runs in CI: rows, migrations, staff log chain, append-only triggers, RLS and the runtime
  login all survive. CI installs PostgreSQL 17 client tools.
- Load: `pnpm load` (sign-up, seed, read-heavy mix, percentiles). Baseline on 2 cores: about 245
  requests a second; at 10 users reads p95 59 ms, writes 88 ms; at 40 users reads 213 ms, writes
  374 ms (CPU-bound).
- [Launch criteria](docs/operations/launch-criteria.md) and the [security review pack](docs/security/review-pack.md)
  for the outside reviewers.
- Finding: a relay-only database role would not narrow anything while the worker needs the owner
  login for workflow metadata changes; moving DDL into its own service is the real fix (planned with
  WP-35 part B).
- Tests: metrics 2, bearer secrets 1, API metrics and access log 1, worker health 2, restore drill 1.

Still open in WP-31: production-hardware load run, point-in-time recovery and alert wiring at
deployment, a timed restore drill, the outside review.

## Earlier session (2026-12-25): launch hardening and code clean-up (WP-31, part A)

The owner asked to harden the platform and clean the code: keep comments that explain why, drop
the ones that restate the code, one PR. Decisions in ADR 0032.

- Web sessions moved to an HTTP-only, strict same-site cookie (`ew_session`), honoured only with the
  web app's `X-EW-Session` header and from its own origin; tokens left in browser storage by
  earlier versions are removed. API clients and agents keep bearer tokens.
- Security headers and request ids on every API answer; 30 s to send a request; GraphQL limited to
  5,000 tokens, 8 levels and 300 fields before anything runs; unexpected GraphQL errors no longer
  show internal messages.
- Database: 60 s statement and idle-transaction limits for runtime queries, 10 s to connect.
- Password sign-in pauses for 15 minutes after 10 wrong passwords in a row; a reset lifts it.
- `ew.audit_log` is append-only for every role (trigger), except when a whole workspace is deleted.
- Production refuses unsafe settings (API and worker); logs redact credentials in all three
  services; CSV exports defuse spreadsheet formulas; axios patched; CI fails on high advisories.
- Clean-up: `@ew/runtime/http` shared by both APIs (cookies, headers, origins, allowlists, body
  parsing); platform commands split into one file per family; the platform's composition loses its
  module sources, suspension check, migration list and adapters to `composition/`; the console kit
  and the report blocks split into focused files; restating comments removed.
- Tests: HTTP helpers 4, cookie sessions and headers 2, GraphQL limits 4, production config 9, sign-in
  pause 1, append-only history 1, database limits 1, CSV 2.

Needs human approval: cookie sessions and their CSRF defence, the sign-in pause, the append-only
history trigger, database time limits, production refusals.

## Earlier session (2026-12-25): the operator console (WP-35, part A)

The owner asked for an admin for us, the creators: module review, clients, settings and more, with
heavy review. Agreed design (ADR 0031, spec [docs/specs/operator-console.md](docs/specs/operator-console.md)):
a separate staff-only app and API on the same platform; staff never build modules or customise
workspaces there; support sees inside a workspace only after its owners approve.

- `@ew/platform/staff`: staff accounts (own table), invites, required authenticator two-factor,
  two-step sign-in with lockout, short sessions, fresh codes for sensitive actions, roles, an
  append-only hash-chained action log (updates, deletes and truncation refused by trigger), and
  support grants (1, 24 or 72 hours) that the workspace's owners approve, decline or end.
- Console services: clients (facts only), staff notes, suspension (commands answer 423
  `WORKSPACE_SUSPENDED`, runs wait), setup and failed runs read under a grant (each read logged and
  shown to the owners), review moved to staff (what changed since the last approved version, new
  permissions flagged), two different reviewers to verify a publisher, featured modules first in
  the catalog, publisher suspension and key revocation. `ew.platform_roles` removed.
- `apps/admin-api`: cookie sessions (`HttpOnly; SameSite=Strict; Secure`), the `X-EW-Staff` header and
  origin on every change, `ADMIN_ALLOWED_IPS`, no-store and no-frame headers, a create-owner
  command. The registry signing key lives only here; the API and worker take the public key.
- `apps/admin`: the console's web app (sign-in with a code, invite enrolment with QR, clients,
  support access, module review, publishers, staff, the action log with export and an intact check).
  Redesigned to the owner's approved boards ("Staff console" row on the design canvas): the
  product's own rail, list pages and record pages, built from the same shadcn parts and classes.
- Customer app: Settings > Support access for owners, a suspended-workspace page, Publishing keeps
  only the publisher's own tabs.
- Tests: staff 16, console and marketplace 15, admin API 6, customer API 1, console web 5, web 4
  new or changed. Browser walkthrough: owner enrols from the server link, asks a client for access,
  the client's owner gives it in their app, staff read the setup (the owner sees each look),
  suspend with a fresh code (the client sees it), restore, and the log checks out intact.

Part B later: customer accounts, platform settings and feature switches, announcements, health,
workspace deletion with a waiting period, data export, ownership changes, a narrower database login
for the console. Then the rest of WP-31 hardening, WP-28 dashboards, WP-25 mobile offline.

Needs human approval: staff authentication, the action log, support access, workspace suspension,
migrations `0001_staff`, `0002_registry_staff`, `0001_console`, `0006_tenant_suspension`.

## Earlier session (2026-12-25): signed packages and the marketplace (WP-16, WP-27)

The owner merged PRs #8 to #11 (WP-04, WP-08, WP-06, WP-33 approved) and decided modules are free:
no prices, billing or payouts. Spec [docs/specs/marketplace.md](docs/specs/marketplace.md), ADR 0030,
developer guide [docs/modules.md](docs/modules.md). One pull request, as the owner asked.

- Accounting refactor: domain folders (ledger, sales-purchases, bank, close, reports), one file per
  object, data files for the starter chart and tax codes. The installed metadata is byte-identical
  before and after (254 components compared).
- `createScenario` in `@ew/sdk/testing`: a module's tests run commands, workflows and refusals as
  named people on a real database. Accounting's tests moved into the module; the generator
  scaffolds the same layout.
- Packages (`ewpkg/1`): one JSON envelope with the manifest, the ordered layer and files; SHA-256
  digest; Ed25519 publisher and registry signatures; 2 MB; no server code. CLI `pnpm ew-module`:
  keygen, public-key, test, pack, sign, verify, publish.
- Registry in Postgres (migration `0001_registry`): reviewers in `ew.platform_roles` (set by the
  operator), invite-only publishers, keys, hashed publishing tokens, versions. Uploads are checked
  (signature, validation, partner tier, publisher name, reserved keys, newer version, a trial
  install that runs model examples); publisher code never runs. Approval countersigns. The
  platform loads approved and pulled packages only after verifying both signatures; pulled
  versions stay where installed but are not offered or upgraded to.
- API `/v1/registry`; web Publishing page (review, your modules, keys and tokens, publishers);
  marketplace in Settings > Modules with search, categories, labels and "What it may do".
- Checked end to end against the local stack: a reviewer invites a publisher, the developer adds a
  key and token in the browser, packs, signs, verifies and publishes with the CLI, the reviewer
  approves, the workspace installs it from the catalog and its model runs.

Not yet: the SDK and CLI are not on npm (they run from a checkout); packages cannot publish their
own events; the registry does not run publisher tests (it runs model examples in a trial install).

Needs human approval: signing and verification, registry, publishing and review endpoints,
migration `0001_registry`.

## Earlier session (2026-12-25): identity security (WP-04)

The owner approved and merged PRs #1 to #7 (WP-07, WP-28, WP-33 and WP-34 reviews approved). Order
agreed for what is left: WP-04 identity; WP-08 rate limits with WP-06 sandboxes; accounting
revaluation (WP-33); WP-16 with WP-27 signed packages and the marketplace; WP-31 hardening; WP-28
dashboards (after hardening, since reports already cover most of it); WP-25 mobile offline last.

WP-04, spec [docs/specs/identity-security.md](docs/specs/identity-security.md), ADR 0027: built.

- Identity service: password reset tokens (hashed, one hour, once, every session ends), two-step
  sign-in with TOTP challenges (five attempts, ten minutes), recovery codes, sealed two-factor
  secrets (refused without SECRETS_KEYS), name and password changes, sessions with their browser,
  external sign-in linked by provider subject (verified email on first use), workspace creation.
- OIDC sign-on (jose): discovery, PKCE, state and nonce stored hashed for ten minutes, ID token
  verified against the provider's published keys (refetched once on rotation); same-site return paths only.
- API: /v1/auth sign-in/mfa, password-reset, account, sessions, mfa, oidc, workspaces; mail through
  SMTP_URL (production refuses to start without it), logged in development.
- Web: code step at sign-in, Forgot and Reset password (token in the fragment, removed from the
  address), "Continue with ..." buttons and the return page, first-workspace page, profile sections
  for account, password, two-factor (QR, key, recovery codes to copy or download) and devices.
- Tests: identity 24 (RFC 6238 vectors, reset, two-factor, sessions, OIDC refusals of wrong state,
  provider, audience, issuer, nonce, signature and old state), API 4 account flows, web 4. Browser
  walkthrough against a local provider: sign-on, first workspace, reset link, password sign-in,
  two-factor, phone sign-in with a recovery code, phone signed out from the profile. All gates green.

Needs human approval: authentication, password reset, two-factor and sign-on (ADR 0027).

WP-08 finished, ADR 0028 (branch `build/rate-limits`):

- `ew.rate_limits` (UNLOGGED) and `ew.rate_hit`: one atomic hit per request against a sliding
  estimate; a refused hit is not counted, so a client that slows down gets through.
  `PostgresRateLimits` (shared by every instance, prunes keys idle for a day) and `MemoryRateLimits`.
- API: commands limited on REST, GraphQL and MCP per person or agent per workspace (reads and writes
  apart) and per workspace in total; system and module work is not limited. `RateLimit-*` headers
  on REST answers; 429 `RATE_LIMITED` with `Retry-After`. Sign-in and account limits use the same store.
- Tests: both stores on the same cases (limit, slide, refused hits, carry-over), 40 concurrent hits
  from two instances never exceed 25, and four API tests over two API instances sharing one database.

Needs human approval: isolation (limits between workspaces and agents, ADR 0028).

WP-06 finished, ADR 0029, spec [docs/specs/sandboxes.md](docs/specs/sandboxes.md) (branch `build/sandboxes`):

- `ew.sandboxes` (visible from the sandbox and its source; written only from the source),
  `TenantDatabase.copyTenantRows` (runtime role, each side under its own tenant through a temporary
  table, tables in reference order, capped) and `dropTenant` (every row, the schema, the tenant).
- `promotionPlan`: base, sandbox and workspace now compared by module and by entry; what both sides
  changed is a conflict. Promotion makes the promoted state the new base.
- Commands `sandboxes.list/current/create/preview/promote/delete` (manageMetadata in the source).
  Connections refuse HTTP, email and tests in a sandbox.
- Web: Settings > Sandboxes (new, open, promote with the change list, conflicts and destructive
  approval, delete) and a banner on every sandbox page with a way back.
- Tests: copy and drop (with references between tables), promotion plan, 8 end-to-end server
  tests, 3 web tests. Browser walkthrough on the demo workspace: made with records in 0.9 s, banner,
  promoted as a version, deleted. It caught two bugs, now fixed: tables copied in the wrong order for
  their references, and the owner's permissions read before they had settled.

Needs human approval: sandbox and isolation (ADR 0029), migration `0005_sandboxes`.

Accounting 0.7.0, revaluation (WP-33, spec section D2, branch `build/revaluation`):

- Revaluation records and the Revalue workflow: open foreign invoices and bills as of the date
  (paid-by-then from allocations, `paidOn` for documents settled later), accounts held in another
  currency (new `currency` on accounts; their lines must be in it, except revaluations). Revaluation
  lines compute the rate on the day, the worth and the adjustment in their own model, with examples.
  One entry with the unrealised result (new role and account 4930), its mirror the next day.
- Tests: 3 server tests (accounts held in dollars; invoices, bills and the dollar account revalued
  and reversed with exact amounts, including a payment after the date; nothing to revalue), and the
  line model's examples. All 39 accounting tests and all gates pass.

Needs human approval: money (revaluation postings, accounts held in a currency).

## Latest session (2026-12-24, night, later): settings, currencies and report colours

Owner request: settings for every workspace and module (business details, currency, time zone,
formats, numbering), themes, colours and the logo; and currencies (an invoice in USD in a KES
workspace, rates refreshed daily from a public API, changeable, no N+1). Discussed first; the owner
agreed: one workspace is one company, conversion opt-in per money field with reports always in the
workspace currency, Frankfurter for rates, people may override display formats. Spec:
[docs/specs/settings-and-currency.md](docs/specs/settings-and-currency.md); ADR 0025 and 0026.

1. **Workspace settings**: business details, regional settings (country, time zone, base currency,
   other currencies, date, time and number formats, week start, fiscal year start), branding
   (accent, report palette, pinned colours) and a logo (PNG, JPEG or WebP, checked by its bytes).
   The base currency is fixed once a converted amount exists.
2. **Personal preferences**: theme (device, light, dark) and display formats, the same in every
   workspace; unset formats follow the workspace.
3. **Module settings**: a new `settings` component; values are tenant-layer patches through the
   pipeline (checked, versioned, kept across upgrades). Models read settings as inputs, sequences
   take patterns from them; the pipeline checks every name.
4. **Currencies**: published rates fetched daily by the worker from Frankfurter (one request per
   currency in use), rates typed by a workspace (they win on their day), one SQL function deciding
   the rate on a day (inverse pairs included). Money fields marked `convert` get `<key>Rate`
   (editable) and `<key>Base`, kept current on save and recalculation; a locked record keeps its
   rate; a missing rate is refused with the pair and the day. Reports add up base amounts and
   convert other money inside the query. Models can read the day's rate (`rates`).
5. **Accounting 0.6.0**: company currency from the workspace; numbering patterns and default terms
   in Settings > Modules > Accounting; journal lines at the entry date's rate unless one is typed
   ("Rate used" shown); invoices, bills and payments in any currency (one per document) posted at
   their rate; paying a foreign document at another rate posts the realised exchange gain or loss.
6. **Web**: Settings > Workspace (business, regional, branding with presets, custom series colours,
   pins and logo), My preferences, Currencies (rates with source and day, history, add a rate, fetch
   now), module settings with a numbering preview. Dates and numbers everywhere follow the formats;
   the accent colours buttons; charts follow the palette, a report's own palette, a block's own
   colours, a choice's own colour and pins; contrast is checked on chosen colours.

Proved by 12 settings and currency tests on Postgres (settings, logo refusals, preferences, module
settings read by a model and a sequence, fetched and typed rates, conversion on save, reports in the
base currency, the base currency lock), 36 accounting acceptance tests (3 new: a USD invoice
numbered by the setting, the realised gain on payment, a line at the day's rate), 69 web tests (5
new) and the Chrome walkthrough (all accounting steps plus settings, numbering, a typed rate, a USD
invoice and the dark overview), with no page errors.

Needs human approval (added): money conversion on save and in reports (ADR 0026); exchange-rate
tables, `ew.fx_rate` and the fetcher (outbound calls to Frankfurter); settings and preference
commands; the logo upload; the `settings` component and its checks; Accounting's foreign-currency
posting and realised exchange differences.

Follow-up the same night (owner review): settings redesigned with the taste skill (design canvas row "Settings for the workspace, and a profile for each person"): settings grouped as Workspace (General with a live invoice preview, Regional and currency, Branding, Exchange rates), Modules (one page per module), People and Connections, each setting a row of name, reason and control with a quiet "Saved"; personal preferences moved to Your profile (user menu) with theme previews and a format preview; KPI cards in a row share one height with the value on one line and the comparison and sparkline at the bottom; an empty money KPI shows its currency.

Later still (owner review): settings and the profile use the record header (breadcrumb, then title); settings menu has icons and fewer words, nothing that assumes a module; exchange rates come for every currency against the base (no list of other currencies), with a searchable page and the document's own rate on invoices, bills and payments. Modules gained a look in their manifest (summary, icon, accent, optional logo and banner): the catalog shows a tile and a name, a module's page shows its banner, details, install, upgrade, remove and its settings. EpochWeave's modules share one style (their accent with a woven pattern and a white mark); others without a logo get a steady colour and their initial. The module generator writes an icon and an accent.

Not yet: revaluation of open foreign balances (unrealised gains, Accounting D2); rounding of
converted line amounts to currencies without cents inside Accounting's models (they round to two
places); documents printed with the business details (when document templates come).

## Earlier session (2026-12-24, late night): reports built from blocks

Owner request: reports that are custom and visual, with blocks modules and the AI can use for any
report logic, basic or complex; then rebuild Accounting's reports with them. Research, design and
decision: [docs/specs/report-blocks.md](docs/specs/report-blocks.md), ADR 0024, and the "Reports" row
of the design canvas.

1. **Grouped queries** (data layer): date buckets (day, week, month, quarter, year, weekday, hour)
   on the workspace's clock; count, sum, average, minimum, maximum and distinct count; conditional
   measures (only records passing a filter, also on a related record's field); ordering by a
   measure; top N. `records.groups` offers all of it to the AI and the API.
2. **Report contracts**: a report is named datasets (groups, statement, records) and blocks of 19
   kinds (KPI, gauge, progress, line, area, bar, stacked bar, combo, donut, treemap, funnel,
   heatmap, calendar, scatter, waterfall, table, pivot, statement, text). The pipeline checks every
   path, measure, bucket and option, whether each block's kind fits its dataset, and types formulas
   with the engine.
3. **Runner**: formulas over measures in the platform's formula language (exact fractions rounded,
   a division by zero gives an empty value); comparison with the period before or the same period
   last year, bucket by bucket; every month of the period shown; totals computed by the database;
   top N with Other; running totals; record lists; only what the reader may read counts.
   `reports.preview` runs an unsaved report; `reports.save` saves one as a checked change.
4. **Web**: blocks on the shadcn chart (Recharts, added by the shadcn CLI) and our own SVG for the
   heatmap, calendar, waterfall, gauge and funnel, themed by new chart tokens; every chart can be
   read as its table; bars and lines open their records. The top right of every report is one
   group: Edit | Download | Print | more. Download gives an Excel workbook (a small writer of our
   own: a sheet per block, numbers kept as numbers with money and percent formats) or CSV; print
   keeps the report and drops the app. Edit mode: blocks get outlines, reorder by drag or buttons,
   duplicate, remove, add; the side panel picks the kind (kinds that do not fit the data are greyed
   out and say what they need), the measures, title, width and options, with a live preview.
5. **Accounting rebuilt** (0.5.0): profit and loss with revenue, gross margin, expenses and net
   profit (with trends), income and expenses by month, revenue to net profit, where the money went
   and top customers above the statement; balance sheet with assets, liabilities, equity and cash
   and assets by group; receivables and payables aging with open and past-due totals, the largest
   balances and the past-due list; a new finance overview.

Proved by Postgres tests of the new queries, pipeline and engine tests of the checks, runner unit
tests, 5 end-to-end report tests and 33 accounting acceptance tests (the new figures agree with the
statements beside them), 64 web tests (rendering, chart to table, edit and save), the workbook opened
by an independent reader, and the Chrome walkthrough (figures, charts, overview, edit mode saving a
change, Excel download, print). Fixed on the way: ExcelJS was rejected (a dependency without a
licence), replaced by the small writer; tokens for charts in both themes.

Needs human approval (added): the data layer's new grouped queries; report formulas through the
engine; `reports.save` and `reports.preview`; the change pipeline's report checks.

## Latest session (2026-12-24, night): the Accounting module, built as a real module

Owner request: build one product module in depth, the way any module is created, installed and
connected; accounting, researched first. Decision recorded in ADR 0020 and AGENTS.md. Spec with the
research and its sources: [docs/specs/accounting.md](docs/specs/accounting.md).

1. **Module tooling**: `pnpm nx g @ew/tools:module` (or `node tools/scripts/new-module.mjs`) makes a
   module package with a manifest, a first object and install tests; Accounting was created with
   it. `modules.available` lists the registry; Settings > Modules installs, upgrades and removes
   modules as checked change sets.
2. **Platform blocks** (ADR 0021): flow states that lock a record and its lines (fields marked
   `editableWhenLocked` stay editable); gap-free sequence numbers given on create or on entering a
   state; transition guards checked again under the record's row lock, so a line saved while an
   entry is posted is either counted or refused. Record pages say why a record is locked.
3. **Accounting, phase A**: chart of accounts (five types, report groups, roles, normal side
   calculated), journals, fiscal periods (closed periods refuse postings), journal entries
   (draft → posted → reversed; posting needs two lines, equal debits and credits above zero and an
   open period; posted entries and their lines never change; numbers like GJ-2026-0001 without
   gaps), lines in any currency converted to the company currency at their rate, a Reverse entry
   workflow, and a setup workflow with a 42-account starter chart and five journals. All of it is
   data: no code in the module.
4. **Fixed on the way**: a lines block's columns were checked against the wrong object; a layout
   that named one workflow hid the record's moves, and actions ignored their stages; yes/no view
   filters ignored their operator ("not archived" showed archived ones); records without a title
   said "Untitled" (now "Draft journal entry").
5. **Proof**: data-layer tests on Postgres for locks, rechecks and numbering under concurrency (20
   writers, no duplicates or gaps); 10 acceptance tests on the live server (setup, numbering,
   every refusal, foreign currency, locks, reversal, roles, isolation); model examples in the
   engine; generator tests; a Chrome walkthrough that installs Accounting from Settings, sets it
   up, posts and reverses an entry; the main walkthrough still at 51 checks. All gates green.

### Needs human approval

- **Money path**: the accounting module's posting rules, line conversion and reversal (WP-33).
- **Data layer and isolation**: write guards (parent share locks, rechecks, `ew.sequences` with
  row-level security).
- **Change pipeline**: new checks for sequences, lines-block columns and reports.
- **Reports and grouped totals** (ADR 0022): new queries over joins, with the reader's scope applied.
- **Receivables and payables** (ADR 0023): posting workflows for invoices, bills and payments;
  `records.recalculate` on locked records; parts that stay open when their parent locks.
- **Import and bank** (phase C): `records.import` writes many records in one transaction; the
  bank matching and posting workflows; fields editable on a locked parent's lines.
- **Year-end close** (phase D): the closing and reopening workflows, the closed-year posting check,
  the `recordGroups` step, and import looking up related records by name.

6. **Reports** (ADR 0022): a generic report component (sections, lines per account, signed totals,
   current and previous period columns) calculated live from grouped totals over a one-level join,
   limited to what the reader may open; `records.groups` for agents and the API; report pages with
   period presets kept in the address, CSV download and account lines that open their records.
   Accounting ships a trial balance, a profit and loss (gross, operating and net profit, against
   the previous period) and a balance sheet (against a year earlier) whose two sides are equal.
   Proved by grouped-query tests on Postgres, runner unit tests, an acceptance test with exact
   figures, and a Chrome walkthrough (balance sheet KES 575,000 = KES 575,000; trial balance totals
   agree). Fixed on the way: the report page imported Node-only code; lint now forbids that in the
   browser app.

7. **Receivables and payables** (phase B, ADR 0023): contacts with payment terms; tax codes kept on
   each line when it is saved; customer invoices and supplier bills whose Issue and Approve
   workflows post one balanced entry (receivable against income and tax, or expense and tax
   against payable) and number them INV-/BILL-{YYYY}-{####}; payments whose allocations are
   checked (direction, contact, open documents, nothing over-allocated) and whose Post workflow
   settles fully paid documents; voiding by reversal, refused when paid; receivables and payables
   aging by days past due. Platform blocks: parts that stay open when their parent locks, model
   aggregates one relation away, `records.recalculate`, find records by id, report dates relative
   to the report's date; workflows see record versions. Hardening found on the way: every posting
   workflow now refuses to run in the wrong state (a reversal of a draft would have posted a
   lone mirror), clears drafts a failed run left, and a document can be linked from one entry
   only. Proved by 17 acceptance tests (exact entries, balances, aging buckets, receivables equal
   to the ledger) and the Chrome walkthrough (issue, pay, age).

8. **Bank reconciliation and CSV import** (phase C): bank statements with opening and closing
   balances and imported lines; Match by amount links each open statement line to the one unmatched
   posted ledger line on that bank account with the same signed amount and a date within the
   statement; a line with no match can be posted to an account chosen on it (bank charges,
   interest), which writes and links its own entry; Mark reconciled is allowed only when every line
   is matched and the opening balance plus the lines equals the closing balance, and then locks the
   statement while its lines' matches stay editable. Platform blocks: `records.import` (rows of text
   converted by the field types, every row checked first, then all saved in one transaction or
   none), a `fail` workflow step with a readable message, model aggregates that test empty fields,
   and an Import from CSV drawer on lists and on documents' lines (columns matched by heading, day-
   or month-first dates, rows checked before import). Proved by 21 acceptance tests and the Chrome
   walkthrough (statement imported from a CSV file, matched, charge posted, reconciled with a
   difference of KES 0.00).

9. **Year-end close and opening balances** (phase D): a Year-end close record per year (no
   overlaps, at most 53 weeks). Close the year checks first (no drafts dated in the year, a retained
   earnings account, a general journal, something to close), then moves the year to Closing (only
   accountants can), writes one entry on the last day that brings every income and expense account
   to zero against retained earnings (credit for a profit, debit for a loss), posts it and closes
   the year. A closed year refuses postings. Reverse entry refuses closing entries; Reopen the year
   (owners and admins) posts the mirror on the same date and reopens it. The profit and loss leaves
   closing entries out, so a closed year still shows its result; the balance sheet and trial balance
   include them. Setup adds Opening balance equity; opening balances are imported into an entry's
   lines naming accounts by code or name. Platform blocks: a `recordGroups` workflow step (typed,
   checked, never acts on a cut list), imports that name related records, related blocks that can
   hide Add. Fixed on the way: a report link with dates opened on "This month". Proved by 29
   acceptance tests (exact closing lines for a profit and a loss, figures before and after, every
   refusal, roles, reopen and close again, opening balances) and the Chrome walkthrough (opening
   balances imported by code, Close the year posts GJ-2025-0003, the closed year still shows its
   KES 120,000 profit).

Still to come in Accounting (D2): revaluation of foreign balances, dimensions.

## Earlier session (2026-12-24, evening): restoring deleted records and keyset paging (WP-07)

Spec: [docs/specs/WP-07-restore-and-paging.md](docs/specs/WP-07-restore-and-paging.md).

1. **Restore**: `records.deleted` lists one object's deleted records, newest first, limited to
   what the person may read; `records.restore` brings one back at the version they saw, if they
   could have deleted it. Restoring is refused with a clear message when another live record now
   holds one of its unique values. It is audited (`restore`), raises a `record.restored` event
   (workflows can start on "is restored"), and puts a line's amount back into its parent's total.
2. **Keyset paging**: list pages continue after the last row's sort values (plus created time and
   id) instead of skipping rows, so deep pages cost the same as the first and no row is skipped
   or repeated when records are added between pages. Old offset cursors still work; a cursor from
   another sort is refused.
3. **Web app**: Undo on the notice after deleting a record; "Recently deleted" in the list's menu,
   a drawer with Restore per record. Deleting no longer asks the server again about the record
   that was just deleted (it used to send four failing requests from the record page).
4. **Proof**: data integration tests on real Postgres (restore, refusals, other tenants; 1,000
   records paged under six sorts and compared with a single read); a showcase test on Postgres and
   OpenFGA (a viewer may not restore; the restored line is back in the invoice total); web tests
   for Undo and the drawer; Chrome walkthrough now 51 checks, no page errors. All gates green.

### Needs human approval

- **Data layer and tenant isolation** (`platform-data` record repository): new restore and
  deleted-list queries, and a new paging query. Every query stays inside the tenant transaction
  under row-level security and the person's read scope; the tests check other tenants see nothing.
- **Permissions (no rule changed)**: restoring uses the existing delete check on the record.

## Earlier session (2026-12-24): record layouts, edit mode, screens and the new look

Owner request: implement the approved design (direction A with the owner's changes) end to end,
with a small test module that has every kind of layout, and test everything, editing included.
Spec: [docs/specs/record-layouts.md](docs/specs/record-layouts.md); ADRs 0018 (layouts, navigation,
screens as metadata) and 0019 (calculated fields).

1. **Metadata and commands** (committed earlier this session): `layout`, `navigation` and `screen`
   component types with pipeline checks; `layouts.save`, `navigation.save`, `screens.save`,
   `layouts.use` (all need `manageViews`); object `picture` and `layout`; relation `parent`.
2. **Calculated fields on save** (ADR 0019): calculation models fill named fields on create and
   update; a parent is recalculated right after one of its lines changes.
3. **Test module** `modules/fixture-showcase`: people and companies with pictures, a lease with a
   guarded flow, invoices and quotes sharing one document layout with lines and totals, tickets
   with a conversation, and a till screen over products and sales.
4. **Web app**: the epochweave.com palette (amber, ink, night rail); list page with views, search,
   filters, sort and display above the table, create and preview drawers at full height on the
   right; one record frame for every kind of record (stage list in the field panel, inline
   editing, editable title, avatar only for people and companies, icon action group, blocks:
   highlights, linked records, lines, document, conversation, history, runs); edit mode on the
   page itself for layouts (drag or keyboard to reorder, hide, rename, add sections, tabs and
   blocks; saving changes every record using the layout) and for the sidebar (folders, links,
   hide, rename); the till screen; home as one ledger in sidebar order; new sign-in; a proper
   not-found and error page; touch and narrow-screen fixes.
5. **Matched to the design canvas** (owner's check): every screen the canvas covers was compared
   with its board and brought to it: the type scale (13/14/15/20/24) on a 16px rem, soft status
   pills with dots, avatar tints, amber focus, the segmented Table/Board switch, the list's tabs,
   toolbar and 45px rows with the open row marked in amber, 520px drawers (preview with Edit and
   Open full page, create with paired short fields and choice buttons), the record header and
   two-column blocks, a left-aligned invoice document, the full-screen till with its night bar, and
   one edit mode that edits the page layout and the sidebar together.
6. **Fixed on the way**: `asText` looped forever on numbers (any number shown as text crashed the
   page); the rail lost its colours because the tooltip trigger joins class names; new layout and
   sidebar elements landed first instead of last when positions had gaps; a document wider than a
   320px screen; the board's move menu and the line edit button were invisible on touch screens.
7. **Proof**: unit tests (web 46, layout/navigation domain 18, commands, pipeline checks, calculated
   fields, showcase integration on real Postgres and OpenFGA); a Chrome walkthrough of 48 checks
   (views, filters, sort, board drag, create and preview drawers, inline edits, guards, lines and
   totals, conversation, layout edit/cancel/save shared by two objects, keyboard reordering, sidebar
   folders, a hand-made object's generated layout, a view-only member, the till, phone widths);
   the design skill's look check with no fixes left (review notes only). All gates green.

### Approved by the owner (2026-12-24, PR #2 merged)

These touch areas AGENTS.md reserves for the owner (money, permissions, the change pipeline):

- **Calculated fields on the money path** (ADR 0019, `runtime-flows` record rules and the parent
  recalculation in `runtime-server`): totals and line amounts are now computed on save.
- **Change pipeline and layering**: new structural component types and their checks
  (`platform-change-pipeline`, `platform-layering`).
- **Permissions (read only)**: new command `records.access` answers whether the person may change
  or delete one record, using the existing checks; it changes no rule and grants nothing.

## Latest session (2026-12-20): the logic engine

Owner direction: build the blocks that any business system is made from; no business method in
code; no product modules in this repository (they are marketplace packages). ADR 0009 records it
and supersedes ADRs 0005, 0006 and 0007.

1. **Logic engine** (`libs/kernel`, WP-12). The old kernel's tax, pricing, costing and primitive
   operations are deleted. The engine now evaluates calculation models: a typed formula language
   with exact fractions, explicit rounding (7 modes), money with currency, decision tables (first,
   collect, unary tests), dated parameters, functions, exceptions ("unless"), checks, examples,
   a trace of every value, a step budget and batch evaluation. Only domain-free built-ins
   (ALLOCATE, BANDS, SPLITBANDS, CONSUME, CLAMP, PRORATE, list functions, REDUCE, dates).
   One WebAssembly build; the native addon is gone.
2. **Proof.** `libs/kernel/kernel-rs/conformance/` reproduces every removed kernel operation as data
   with the same numbers (document components inclusive and exclusive, components on earlier ones,
   line and document rounding, price selection, FIFO and moving-average costing, bands, caps,
   proration), plus language features and 18 rejected-model diagnostics. Property tests (2,000 cases
   each) for exact arithmetic, rounding and allocation. Clippy clean.
3. **Platform.** Component type `rule` (ZEN) replaced by `model`. Model elements merge layer by
   layer by id, so an extension pack or tenant changes one value, adds an input or a dated
   parameter version, or removes an element, without restating the model. `ctx.models` gives
   modules the effective model in force. The ZEN runtime and `@gorules/zen-engine` are removed.
4. **No product modules.** `payroll`, `payroll-ke` and `@ew/contracts/payroll` are removed. Two test
   fixtures (`modules/fixture-calc`, `modules/fixture-calc-extension`) prove install -> layer ->
   tenant patch -> evaluate, including dated parameters, exceptions, removal, broken-model
   diagnostics and model checks.
5. **Gates.** The purity check now fails if engine source names any business concept (tax, price,
   payroll, stock, discount, invoice, ...). AGENTS.md, docs/architecture.md and work-packages.json
   updated; product-module packages (WP-17 to WP-22, WP-29) are marked `marketplace`.

Local note: the wasm32 Rust target cannot be downloaded in this environment, so local runs used
the development host of the same core (`EW_ENGINE_DEV_CLI`). CI builds and tests the WebAssembly
file. Confirm the CI run is green.

## Session 2 (2026-12-20, afternoon): platform foundation

Owner: "proceed with the rest; decisions yes". Recorded: ADR 0009 approved; exact big numbers;
local wasm32 target still unavailable here (CI builds WebAssembly).

| Package                         | Result                                                                                                                                                                                                                                   | Proof                                                              |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Engine                          | Exact numbers of any size (limit ~1,200 digits, LIMIT error); licence gate covers Rust crates                                                                                                                                            | `kernel-rs`, `pnpm check:licenses`                                 |
| WP-06 change pipeline           | Every metadata change checked against the whole workspace: schemas, layering, references, models (type check + all examples), module install/upgrade (three-way merge)/uninstall, data loss approval; versions, rollback; Postgres store | `platform-change-pipeline`, `runtime-module-host`                  |
| WP-07 tenancy + data            | Forced row-level security, runtime role without BYPASSRLS, per-tenant schemas; storage planned from metadata; records with validation, optimistic locking, audit and outbox in one transaction                                           | `platform-tenancy`, `platform-data` (real Postgres)                |
| WP-04 identity                  | Accounts, workspace owner on sign-up, Argon2id, hashed session and invitation tokens, roles with a guaranteed owner                                                                                                                      | `platform-identity`                                                |
| WP-23 design system             | Tokens (light and dark, AA contrast tested), Radix components, ledger table, ⌘K command menu, status thread, exact-decimal formatting                                                                                                    | `ui-tokens`, `ui-components`                                       |
| WP-24 web app                   | Metadata-driven screens: lists, forms, record pages with status threads, history, sharing, inbox, runs, layer-aware builder with roll back, settings, Ctrl+K                                                                             | `web`, `api` (end to end in Chrome)                                |
| WP-24b views                    | Saved views (workspace and personal), filters, sorts, grouping, search, editable grid, kanban with flow-aware moves                                                                                                                      | `web`, `platform-data`, `api` (end to end in Chrome)               |
| WP-26 AI composer               | Gateway (Anthropic or OpenAI-compatible, budget), interview, editable blueprint, matching, compile, in-memory scenario tests, apply                                                                                                      | `platform-ai-gateway`, `composer-*`, `runtime-flows`, `api`, `web` |
| WP-10 events                    | Versioned contracts, outbox relay (SKIP LOCKED), exactly-once inbox, retries and dead letters                                                                                                                                            | `platform-events`                                                  |
| WP-08 commands + API generation | Typed commands with permissions and agent scopes, parity test, MCP tools, OpenAPI, GraphQL SDL                                                                                                                                           | `platform-commands`, `platform-api-gen`                            |

CI runs a Postgres service for the integration tests.

## Session 3 (2026-12-22 to 23): API, worker, access control

- Rules in blueprints (ADR 0016): conditions on a record's own fields, on save or before a move,
  compiled by code into validation models and flow guards; editable in Build with AI (Rules under
  each object); prompt 2026-12-23.4 writes them (with "when" for conditional rules). Generated tests pick values that pass simple rules.
  End to end in the API test: the preview runs the rules, and the built system refuses signing
  without a deposit and a zero rent with the rules' messages. Rules across records (overlaps,
  credit limits, stock) need related records in validation models: next platform step.
  Rules read linked records too ("Customer.Credit limit", "Matter.Status", one link deep): the
  record rules runner gets them from the caller (LinkedRecords), the platform loads them with the
  caller's read access, the scenario runner from its records, and the pipeline checks the linked
  fields and types. Prompt 2026-12-23.5; the editor offers linked fields.
  Rules count and add up other records (2026-12-24): blueprint conditions take count or sum with
  filters (a value, a field of this record, this record); they compile to model inputs with an
  `aggregates` spec; the repository computes count and sum (money keeps its currency, mixed
  currencies fail), leaving the record being saved out; the scenario runner computes them from its
  records; the editor builds them ("Number of other records…", "Sum over other records…").
  Prompt 2026-12-24.1. The API test builds "One lease per unit" and sees it refuse a second lease.
- Module event contracts (WP-16, ADR 0017, 2026-12-24): manifests declare published events as data
  (name, version, typed payload) and the events they listen to; the platform registers a bus
  contract for each; a module's own workflows publish with a `publishEvent` step (pipeline and
  engine refuse it anywhere else); workspaces start workflows with a `moduleEvent` trigger and read
  the payload as `event`. Fixture `fixture-events` (partner, no server code) proves it end to end
  in `runtime-server` (module-events.test.ts).
  Rules may read the record's own stage ("when Status is not Cancelled"). Targeted eval on six
  booking and payment cases: all built, every scenario passed; the model wrote no-double-booking,
  overlapping-dates (two filters), fully-paid and lines-before-issue rules on its own.
  Full run on prompt 2026-12-24.1: 87% built (baseline 90%), 99.4% concepts, 98.8% tests; 78 of
  100 blueprints used counts or sums. Fixes from its failures: a sum over no records counts as
  nothing (passes "at most" and "equal 0", fails "at least"); an unticked box matches "is false";
  filters take "one of" a list of stages. Prompt 2026-12-24.2.
  Re-run of the 12 cases that failed: 10 now build. Left: comparing a date with a date-time
  ("licence valid for the whole trip") is refused as different kinds of value; one scenario moved a
  delivery before choosing its rider.
  Full run on prompt 2026-12-24.2 (the new baseline): 90% built, 98.5% concepts, 100% flows, 98.8%
  tests; 80 of 100 blueprints count or add up records. What still fails: rules two links deep
  ("Loan.Member", "Contact.Company": four cases), date against date-time, a status field named in
  Swahili ("Hali"), and the model's own scenario mistakes.
  Evals have no schedule (a full run costs about US$16): fixes are checked on the cases they
  concern (`[evals-only: …]`) or on the cases the baseline did not build (`[evals-failed]`).
- Rules follow two links (2026-12-24): "Loan.Member" compares as a link, "Loan.Member.Suspended"
  reads the second record. The platform loads it with the caller's read access, like the first;
  the scenario runner from its records; the pipeline checks the nested input. Prompt 2026-12-24.3;
  the editor offers two-link fields. The API test refuses a lease whose renter's guarantor is
  blacklisted.
- New arrangement (2026-12-24): lists open a record in a side panel beside them (change it
  without losing your place, "Open page" for more; the URL keeps it); record pages lead with the
  record's name and a stage path across the page (passed stages ticked, moves beside it, blocked
  moves say why), then tabs for details, linked records (every record of another object that links
  here) and history; home greets you and shows records with counts, what waits on you and recent
  runs; the sidebar has a workspace menu (settings, light, dark or device theme, sign out), a quick
  create button, record counts and an inbox badge; settings use a side menu; tables show choices
  as pills and linked records as chips; list titles show their count.
- New design (2026-12-24): components reinstalled by the shadcn CLI in the Nova style (bordered,
  transparent inputs that sit on the page, 32 px controls, 8 px radius); a new palette (neutral
  surfaces, ink primary buttons, one cobalt accent for focus, selection and flows); 14 px type on
  each platform's interface font; a flush sidebar instead of a sheet over a tinted ground; lighter
  tables without vertical rules; record pages as a document with a properties card, a save bar
  when something changed, and stages and history beside it; home tiles with record counts. Fixed
  selects that showed empty (a time zone outside the browser's list, "none" choices).
- Module uninstall keeps data (WP-16, 2026-12-24): a module's tables are archived when it is
  uninstalled (renamed "<table>__arch<n>", data kept, no approval asked) and restored when it is
  installed again; the workspace's own objects are still dropped with approval. Tested end to end
  in `runtime-server` (module-events.test.ts).
- Workflow editor in the web app (2026-12-24): Builder > Workflows lists them; a workflow opens on
  a canvas (trigger, then steps top to bottom, a + between any two) with the selected card's
  settings beside it. Forms for record create, update and stage moves, approvals, waits, email
  and web API calls; "Insert data" adds the trigger's or an earlier step's data as a formula; other
  steps (branches, repeats, forms, code, module steps) and the whole workflow can be edited as
  JSON. Changes stay a draft in the browser until Publish (a checked metadata change). The panel
  shows runs (a chosen run marks each step on the canvas; running ones can be cancelled), versions
  from the metadata history (restore into the draft), a webhook's address and secret, and Test run
  for hand-run workflows. Records offer their hand-run workflows in the record menu. Metadata now
  returns the installed modules' events, which the trigger form offers. Walked through in Chrome:
  a lease created a "Welcome pack for 4B" task through a workflow built on the canvas.
- Dates against date-times in rules (2026-12-24): a date-time compared with a date is compared by
  its calendar day in the workspace's time zone. The compiler adds a day input (`days` on the
  model); the platform fills it from the workspace setting, the scenario runner from its time zone.
  Prompt 2026-12-24.4.
  Full eval run with rules: 90% built, 97.6% concepts, 100% flows, 98.9% tests (the new baseline).
  Fixes it found: rule guards are on: manual (on: transition runs them on every move); the
  scenario runner gives rules the linked record's id, not the scenario's name for it; links compare
  with links (a reviewer who is not the preparer); samples take the currency a rule names.

- First real eval runs (Claude Sonnet 5.5 on Microsoft Foundry, 3 cases): the setup works end to
  end. Fixes from them: the Anthropic answer tool is offered (tool_choice auto) rather than forced,
  which some models and platforms refuse; provider errors carry the provider's reason, and a 403
  no longer says the key was refused; busy providers (429, 503, 529) are asked again up to 4 times,
  as retry-after says or after 2, 4, 8, 16 s, within 90 s. Generated tests now create linked records
  that need links of their own first (Lease -> Unit -> Property), which made valid designs fail;
  cycles of required links are skipped; "An assignment". The eval report lists each failed test's
  first failing step and whether our generator or the model wrote it. The Name field the compiler
  adds for a title is optional (the model's scenarios never fill it), and scenario checks on a link
  compare with the linked record's id ({ $ref }). After these, 3 of 3 cases: 99% of tests pass.
- First full run (100 cases, Sonnet 5.5): 51% built, 99.1% of expected concepts and 98.6% of
  status flows found, 97.3% of tests passed, about 1.1M tokens, 36 s per case. Every failure was in
  a test the model wrote: date-times without a T (now read leniently: "2027-03-01 09:00", no zone =
  UTC), rules a blueprint cannot express yet (limits, overlaps, payment before a move; the prompt,
  version 2026-12-23.2, now puts order rules into stages and moves and names the rest as rules to
  add later), and a few slips. Next composer feature: conditions on moves and saves in blueprints.
- Second full run (prompt 2026-12-23.2): 87% built, 98.2% concepts, 100% flows, 100% tests; it is
  the committed baseline. Not built: bare amounts in a field without a currency (now the blueprint's
  one currency, else XTS), the status named by its flow ("Hatua za mkataba"; now accepted), and one
  draft over 170 s. `[evals-only: id,id]` reruns named cases from a branch.

- Access fix (owner approved; still needs review before main): `flush()` returned at once when
  another process held the queue, so a person who signed up, accepted an invitation or had a role
  changed at that moment could be refused until the worker's next run. New `AccessControl.settle()`
  waits its turn (up to 5 s) and applies until every change queued before the call is in OpenFGA;
  sign-up, invitations, role, member and agent changes use it. Tests hold the queue's lock and show
  each path now works (they fail with the old behaviour). ADR 0010 updated.
- Deadlock fixed in the same code (found by the eval harness hanging in CI): applying changes held
  one owner-pool connection and asked the pool for another to count what was left. The owner pool
  has 4 connections, so 4 callers at once (such as sign-ups during a worker run) waited on each
  other for ever. The count now runs after the connection is given back; a test runs 16 callers
  at once (it hangs with the old code).

- WP-30: composer evals (`apps/composer-evals`). 100 business descriptions with the concepts and
  status flows a good design must have; each runs on the real platform in its own workspace
  (model set up as in Settings > AI, interview, draft, preview with pipeline checks and scenario
  tests, build). Reports build rate, concept and flow coverage, scenario pass rate, size, tokens
  and time; compares with a committed baseline and fails on regressions. Nightly workflow runs
  once the repository has the model secret and variables. Checked through the CLI against a
  local OpenAI-compatible stand-in; no real-model run yet (no key here).

- Visual pass with the third-party taste-skill (installed for the agent only, not in this repo; its
  scripts were reviewed first, and its font advice was not taken because SIL OFL is not on the
  licence allowlist). The app now sits on a tinted ground with the work on a raised sheet (new
  `ground` token, `shadow-sheet`, `radius-sheet`); the palette moved to indigo thread on cool
  linen, with contrast tested on every ground. The rail has one-colour icons and a workspace tile;
  page headers are compact with an icon and context; the record page has a side pane for stages and
  history (stages, fields, history on phones); the start page offers "Describe your business" or
  "Add an object yourself"; sign-in sits on a sheet. Options carry a mark from metadata colour: ring
  where a flow starts, dot on the way, square where it ends; a named tone (settled, attention,
  refused, thread) wins, so no business meaning is guessed. Kanban lanes and grid headers are tinted.
  shadcn files untouched. Checked in Chrome at desktop, phone and dark.

- WP-26: AI composer (ADR 0016). AI gateway per workspace (provider, model, key in a connection,
  usage and monthly budget). Describe a system, answer a few questions, edit the blueprint the AI
  writes, then preview: plain code compiles it, the pipeline checks it, and its scenarios plus
  generated tests (required fields, every flow state reachable) run in memory on the proposed
  metadata. Building is an AI change people apply. Checked end to end in Chrome through a local
  OpenAI-compatible stand-in (10 of 10 tests, then the built objects worked).
- shadcn styles need `shadcn/tailwind.css` (its variants over Radix's data-state); it was missing,
  so switches and checkbox fills did not show their state. Imported in @ew/ui/tokens.
- UI rebuilt on shadcn/ui (style radix-mira), installed with the shadcn CLI and never edited; our
  tokens give it the EpochWeave look (AGENTS.md rule). Views spec written from the reference CRM's public
  docs only: docs/specs/views.md.
- WP-24b views: a view bar (view menu, search, filter and sort chips, options for layout,
  grouping, fields and compact cards, Save, Save as new view, Reset), a grid you edit like a
  spreadsheet (resize and reorder columns, header menus, grouping, selection with delete, counts)
  and a kanban board (drag runs status transitions; a refused move bounces back with the reason).
  Checked end to end in Chrome against the running API.
- WP-24: the web app (`apps/web`, ADR 0015). Every screen comes from `metadata.resolved` and
  `workspace.myAccess` (new commands); writes go through the same commands as every client.
  The builder keeps changes to module components as workspace patches, so they can be undone and
  survive upgrades. Checked end to end in Chrome against a running API (sign up, build an object,
  create a record, move it through a flow, edit it, light, dark and phone widths).
  React hooks lint rules now apply to UI code.
- WP-23: design system (`@ew/ui/tokens`, `@ew/ui/components`). Paper, ink and rules with one
  indigo accent, the thread; status flows are drawn as a thread with knots. System fonts with
  tabular figures: SIL OFL fonts are not on the licence allowlist, so a bundled typeface needs an
  exception approved by the owner.
- `apps/api` (REST, GraphQL, MCP, OpenAPI over one command bus) and `apps/worker` (event relay,
  permission flush). Storage changes run inside metadata apply.
- WP-09: identity no longer knows role names; roles, grants, sharing and agents live in
  `@ew/platform/authz` on OpenFGA v1.23.1 (bumped from 1.8.16 for idempotent writes).
- The provenance allowlist is empty: the UUID helper was rewritten, not excused.
- WP-32: connections. Protocols (http, smtp) in the platform; providers (SMS, WhatsApp, payments)
  belong to marketplace modules that use connections through `ew_http`. New capability
  `manageConnections`. The SDK now accepts manifests without fields that have defaults.
- WP-14b: schedule and webhook triggers; workspace time zone setting; `@ew/platform/secrets`
  (AES-256-GCM with key rotation) seals webhook secrets. Scheduled and webhook runs act as the
  person who last saved the workflow. Module-event triggers wait for module event contracts (WP-16).
- WP-15: sandboxed code. The Extism SDK does not cap a plugin's own memory; the host rewrites
  the module's memory section instead. Plugin author guide: docs/extensions.md.
- WP-14: workflows on Postgres instead of Restate (BSL licence, one service fewer; ADR 0012).
  `@ew/runtime/server` is the composition shared by API and worker. Removed leftover
  business-specific error codes from shared utils.
- WP-13: status flows and record validation models (WP-11's write path). The engine reports every
  failed check with `allChecks`; a bug where checks over a list no value used never ran is fixed.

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
