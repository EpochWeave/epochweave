# Architecture decision records

| #    | Title                                                                                                                                             | Status              |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| 0001 | [Monorepo: pnpm + Nx, TypeScript 6, ESM](0001-monorepo-tooling.md)                                                                                | Accepted            |
| 0002 | [Infrastructure choices and the licence allowlist](0002-infra-and-licences.md)                                                                    | Accepted            |
| 0003 | [Modules are installed at runtime from a registry](0003-modules-installed-from-registry.md)                                                       | Accepted            |
| 0004 | [Layered metadata](0004-layered-metadata.md)                                                                                                      | Accepted            |
| 0005 | [Rust kernel build: one crate, native addon and WASM](0005-rust-kernel-build.md)                                                                  | Superseded by 0009  |
| 0006 | [Kernel holds primitives; business logic is data](0006-kernel-primitives-logic-as-data.md)                                                        | Superseded by 0009  |
| 0007 | [Rules runtime: our interpreter on the pinned ZEN expression engine](0007-rules-runtime.md)                                                       | Superseded by 0009  |
| 0008 | [Model-agnostic AI gateway, configured per workspace](0008-ai-gateway-per-workspace.md)                                                           | Accepted            |
| 0009 | [Logic engine: business methods are data, the engine only runs them](0009-logic-engine.md)                                                        | Accepted            |
| 0010 | [Access control: roles are data, relationships live in OpenFGA](0010-access-control.md)                                                           | Accepted            |
| 0011 | [Status flows run on our interpreter](0011-status-flows.md)                                                                                       | Accepted            |
| 0012 | [Durable workflows on Postgres instead of Restate](0012-workflows-on-postgres.md)                                                                 | Accepted            |
| 0013 | [Sandboxed code: Extism plugins at extension points, QuickJS for code steps](0013-sandboxed-code.md)                                              | Accepted            |
| 0014 | [Connections: protocols in the platform, providers in modules, one guarded way out](0014-connections.md)                                          | Accepted            |
| 0015 | [Web app: a metadata-driven single-page app over the command API](0015-web-app.md)                                                                | Accepted            |
| 0016 | [AI composer: a blueprint compiled into checked, tested change sets](0016-ai-composer.md)                                                         | Accepted            |
| 0017 | [Module event contracts: typed events declared as data](0017-module-events.md)                                                                    | Accepted            |
| 0018 | [Record layouts, navigation and screens as metadata](0018-record-layouts.md)                                                                      | Accepted            |
| 0019 | [Calculated fields from calculation models on save](0019-calculated-fields.md)                                                                    | Accepted            |
| 0020 | [Product modules in the repository, built as real modules](0020-product-modules-in-the-repository.md)                                             | Accepted            |
| 0021 | [Locked states, sequence numbers and guards checked under lock](0021-locked-states-and-sequences.md)                                              | Accepted            |
| 0022 | [Reports as metadata, calculated live from grouped totals](0022-reports.md)                                                                       | Accepted            |
| 0023 | [Parts that stay open, rules one relation away, recalculation, relative report dates](0023-documents-that-settle.md)                              | Accepted            |
| 0024 | [Reports are datasets shown by blocks](0024-report-blocks.md)                                                                                     | Accepted            |
| 0025 | [Settings in three scopes: workspace, person and module](0025-settings.md)                                                                        | Accepted            |
| 0026 | [Currencies: a base currency, daily rates and opt-in conversion](0026-currencies-and-rates.md)                                                    | Accepted            |
| 0027 | [Account security: password reset, TOTP two-factor sign-in, OpenID Connect](0027-identity-security.md)                                            | Accepted            |
| 0028 | [Rate limits shared through Postgres, on every command](0028-shared-rate-limits.md)                                                               | Accepted            |
| 0029 | [Sandboxes are workspaces; changes are promoted, records never are](0029-sandboxes.md)                                                            | Accepted            |
| 0030 | [Signed JSON module packages and a reviewed registry; modules free for now](0030-module-packages-and-registry.md)                                 | Accepted            |
| 0031 | [A separate staff console with its own accounts and customer-approved support access](0031-operator-console.md)                                   | Accepted            |
| 0032 | [Launch hardening: cookie sessions, bounded requests, locked accounts, append-only history](0032-launch-hardening.md)                             | Accepted            |
| 0033 | [Operations: metrics without a client library, a restore drill in CI, a repeatable load test](0033-operations.md)                                 | Accepted            |
| 0034 | [Console part B: customer accounts, switches, notices, health, and a workspace's end of life](0034-console-operations-and-workspace-lifecycle.md) | Accepted            |
| 0035 | [Typed queries for fixed tables (Kysely), generated table types, the worker on NestJS](0035-typed-queries-and-the-worker-on-nest.md)              | Accepted            |
| 0036 | [Workspace start: platform pages in the sidebar, onboarding state, approvals with notifications, dashboards as reports](0036-workspace-start.md)  | Accepted            |
| 0037 | [The assistant: one panel for questions and changes; changes run only when the person confirms](0037-assistant.md)                                | Accepted            |
| 0038 | [Connectors: services described as JSON, connected per workspace, used by workflows and the assistant](0038-connectors.md)                        | Accepted            |
| 0039 | [Connectors are written, tested and published in the console; workspaces connect](0039-published-connectors.md)                                   | Accepted            |
| 0040 | [Connector actions in a side panel, grouped by domain; each step keeps its connector version](0040-connector-steps-panel.md)                      | Accepted            |
| 0041 | [Workflow runs are inspected on the canvas: each step's status, input and output](0041-workflow-run-inspector.md)                                 | Accepted            |
| 0042 | [A library of common connectors arrives in the console as drafts](0042-connector-library.md)                                                      | Accepted            |
| 0043 | [EpochWeave is the tool Vincent uses to deliver client systems](0043-a-tool-for-delivering-client-systems.md)                                     | Accepted            |
| 0044 | [Production runs on one server with Docker Compose and Caddy](0044-hosting-on-one-server.md)                                                      | Accepted            |
| 0045 | [Sample data is a component, loaded in one joined transaction without events](0045-sample-data.md)                                                | Accepted            |
| 0046 | [Files go straight to S3-compatible storage; the database decides who may touch them](0046-files.md)                                              | Accepted            |
| 0047 | [Documents are data, rendered to PDF by pdfmake in the server](0047-branded-documents.md)                                                         | Accepted            |
| 0048 | [Calculated fields made in the Builder, kept right across records](0048-calculations-without-code.md)                                             | Accepted            |
| 0049 | [Things that can run out are counted by the platform, under a lock](0049-capacity.md)                                                             | Accepted            |
| 0050 | [A field can take its value from the linked record, and keep it](0050-values-taken-from-a-link.md)                                                | Accepted            |
| 0051 | [Interfaces are their own packages, matched to each client's fields](0051-interface-packages.md)                                                  | Accepted as a trial |
| 0052 | [One small service owns the tables; every other login is narrow](0052-one-owner-of-the-tables.md)                                                 | Accepted            |
| 0053 | [A record is assigned with a field that names a person](0053-records-assigned-to-people.md)                                                       | Accepted            |
| 0054 | [People are told about records that concern them](0054-telling-people-about-their-records.md)                                                     | Accepted            |
| 0055 | [A role can hide fields, and hidden values leave the server for nobody who holds it](0055-fields-a-role-does-not-see.md)                          | Accepted            |
| 0057 | [Rules are made in the Builder as sentences](0057-rules-as-sentences.md)                                                                          | Accepted            |
| 0058 | [A failed workflow run goes on from where it stopped](0058-trying-a-run-again.md)                                                                 | Accepted            |
| 0059 | [Workflow formulas read the records a link leads to](0059-workflow-formulas-follow-links.md)                                                      | Accepted            |
| 0060 | [Sharing work out, and trying a workflow without doing it](0060-sharing-out-and-trying-workflows.md)                                              | Accepted            |
| 0061 | [Indexes for the order of lists, and saving many records at once](0061-indexes-for-lists-and-saving-many.md)                                      | Accepted            |
| 0062 | [What workflows change while you work, and what their runs show](0062-what-workflows-change-and-show.md)                                          | Accepted            |
| 0063 | [Checks that depend, documents with several tables, reports for some roles](0063-checks-documents-and-reports-that-fit-the-work.md)               | Accepted            |
| 0064 | [Workflows of a workspace run in a lane of their own](0064-workflows-in-lanes.md)                                                                 | Accepted            |
| 0065 | [A check can hold against other records too](0065-checks-other-records-may-not-break.md)                                                          | Accepted            |
| 0066 | [AI that builds more, and agents that are offered less](0066-ai-that-builds-more-and-agents-that-are-offered-less.md)                             | Accepted            |
| 0067 | [AI that proves what it builds, and parts that follow their whole](0067-ai-that-proves-what-it-builds.md)                                         | Accepted            |
| 0068 | [A sidebar of what people go to, and icons that say what a thing is](0068-a-sidebar-of-what-people-go-to.md)                                      | Accepted            |

A number that is missing was never merged. A decision that no longer holds says which one replaced it; it stays here because it explains
how the current one came about.
