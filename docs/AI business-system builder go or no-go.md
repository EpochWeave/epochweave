# AI business-system builder: go or no-go

Dec 19, 2026 · @VincentNdegwa

## Verdict: go, as a platform for any business system

**Move forward with the full vision: one engine of tested blocks, plus an AI that builds any business system from a conversation.** CRM, HR, property, finance, inventory, services, schools and custom processes are all templates and blueprints on the same engine. No single vertical defines the product.

What to narrow is the market, not the product. Launch in Kenya first, where local compliance and payments give an edge the global players lack. Sell two ways:

- **Self-serve owners**, who start from a template or a blank workspace.
- **Builders** (consultants, accountants, implementers), who use the AI to set up systems for many clients.

Why go:

- **AI app builders are generic.** Airtable Omni, Softr and Zoho Creator build tables, forms and workflows, but they ship no ledger, stock, payroll or tax rules, and they price in dollars per seat.
- **ERPs are deep but need implementers.** ERPNext and Odoo have the business logic, but a non-technical owner can’t reshape them alone. Frappe’s smallest SMB package starts at $1,800 of partner time.
- **Local tools are fixed products.** Kenyan accounting, HR and sales tools solve one job and can’t be reshaped to a business’s own process.
- **Integration is the gap.** A 2026 Visa survey found only 19% of SMEs use platforms that combine payments with day-to-day business management.
- **Compliance pushes every business.** eTIMS applies to all taxpayers in business, and since January 2026 iTax checks returns against eTIMS data. Tax and payments come as shared blocks, so every system built on the platform gets them.

Why it could still fail: SMB SaaS loses a median of about 4.7% of customers a month, prices are low, “build anything” is hard to market, and the engine is a large build. The build plan sets launch criteria, and the kill criteria below decide whether to continue.

**Kill criteria (summary):** within 6 months of launch, at least 50 paying businesses across at least 3 different kinds of business, under 4% monthly churn, and a typical owner going from description to a working system in under 1 hour without our staff. Miss two of three and stop or pivot.

## The product

A business owner signs up, picks a starting template (sales and CRM, property, HR, inventory, service jobs, or blank) and talks to an AI that shapes the system from pre-built, tested blocks. The AI never writes application code. It reads and changes metadata: objects, fields, relations, rules, views, workflows and agents.

Four parts make it up:

1. **Block engine.** Generic blocks (objects, fields, views, forms, workflows, agents, roles) plus business blocks with the rules built in (ledger, stock, pricing, tax, payroll, bookings, leases, approvals).
2. **AI composer.** Interviews the owner, writes a plain-language blueprint, turns it into block configuration, then tests it with example scenarios before anything goes live.
3. **Marketplace.** Views, blocks, integrations and whole vertical blueprints published by us, partners and developers.
4. **Platform features at Twenty’s level.** App installs, integrations, APIs, webhooks, permissions and an SDK for developers.

## Market

**The global category is large and growing. The local wedge is large and underserved.**

- **Global low-code market.** Estimates for 2026 range from about [$31.6B (Mordor Intelligence)](https://www.mordorintelligence.com/industry-reports/low-code-development-platform-market) to [$48.9B (Fortune Business Insights)](https://www.fortunebusinessinsights.com/industry-reports/skincare-products-market-102972). Mordor expects SMEs to be the faster-growing segment, at about 21.9% a year.
- **Category signal.** Airtable was bought by Bending Spoons for an enterprise value of [$1.285B](https://techcrunch.com/2026/08/04/bending-spoons-to-buy-airtable-for-1-28b), roughly 80% below its 2021 peak, while still growing ARR about 20% to around $480M. The demand is real. Horizontal tools for everyone are becoming a scale-and-margin game run by large operators.
- **Kenya.** KNBS counts about [7.41 million MSMEs](https://www.the-star.co.ke/news/realtime/2022-12-15-cybercrime-and-costs-slow-smes-adoption-of-technology-in-kenya), only about 1.56 million of them licensed. The licensed, tax-registered businesses are the reachable market.
- **Forcing function.** From January 2026, KRA [validates returns against eTIMS data](https://assets.kpmg.com/content/dam/kpmgsites/ke/pdf/thought_leaderships/tax/2026/eTIMS.pdf.coredownload.inline.pdf), so expenses without eTIMS invoices can be disallowed. KRA is also [working to connect M-Pesa, bank merchant payments and other platforms to eTIMS](https://techtrendske.co.ke/2026/12/14/kra-etims-integration-mobile-money-banks/).
- **Gap.** In Visa’s 2026 _Pay and Get Paid_ survey, which included 256 Kenyan SMEs, only [19% used integrated platforms](https://allafrica.com/stories/202611030294.html) that combine payments with business management.

What this means: a Kenyan business can pay for software it understands, that keeps it compliant and that fits its own process. That last part is what today’s local tools lack.

## Competitors

**Many products already build apps from a prompt. None combines business blocks with built-in rules, local compliance, offline mobile and a tested AI composer.**

| Competitor                                                                                                                                                                                               | What it does                                                                              | Price (2026)                         | Gap we exploit                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------- |
| [Airtable Omni](https://www.airtable.com/platform/app-building)                                                                                                                                          | AI builds tables, interfaces and automations from production components                   | $20–24 per seat a month (Team)       | No accounting, stock or tax blocks. Dollar pricing per seat. New owner focused on margins.         |
| [Softr AI Co-Builder](https://www.softr.io/blog/introducing-softr-ai)                                                                                                                                    | AI builds a database and business app with permissions                                    | From $19 a month (Basic, annual)     | Portals and internal tools. No ledger or offline mobile.                                           |
| [Zoho Creator Zia App Builder](https://help.zoho.com/portal/en/kb/creator/developer-guide/creating-applications/create-applications/articles/creating-applications-using-plan-mode-with-zia-app-builder) | Plan mode writes a requirements document, then generates forms, workflows and permissions | AI on paid plans only                | Strongest direct rival. Low-code with Deluge scripting, aimed at builders rather than shop owners. |
| [Twenty](https://docs.twenty.com/getting-started/core-concepts/apps)                                                                                                                                     | Open-source CRM with objects, views, workflows, agents and a TypeScript apps SDK          | Open source (AGPL), cloud plans      | CRM only. Built for technical teams. No AI composer for non-technical users.                       |
| [ERPNext / Frappe](https://frappe.io/erpnext)                                                                                                                                                            | Metadata-driven open-source ERP with KRA compliance through partners                      | $0 license. Success Pack from $1,800 | Needs an implementer. Rigid for non-technical owners.                                              |
| [Odoo AI](https://www.odoo.com/app/artificial-intelligence-features)                                                                                                                                     | Agents, tools and skills inside the Odoo suite                                            | Per-app pricing                      | AI helps with tasks, it doesn’t design the system. Customizing still needs Studio or developers.   |
| [Runik AI](https://dynamicbusiness.com/ai-tools/runik-ai-business-management-platform.html)                                                                                                              | Chat builds tables, views and dashboards. 26 industry templates. MCP server               | Free for 1 user                      | Closest to the pitch, but generic tables with no business rule blocks or local compliance.         |
| [AmisiERP](https://www.positioniseverything.net/tools/amisierp/)                                                                                                                                         | Kenyan POS, inventory, eTIMS and M-Pesa reconciliation                                    | KES 2,500–6,900 a month              | Fixed product. Can’t be reshaped to a business’s process.                                          |

The real threats are Zoho, which is cheap, global and already does plan-then-build, and a local software vendor adding AI customization. Our defence is having business blocks, local compliance and tested AI changes ready before either of them does.

## Risks and mitigations

**The biggest risk is building too much before one vertical works.**

| Risk                               | Why it matters                                                                                                                                                    | Mitigation                                                                                                                                                                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scope explosion                    | “Any system” means years of building before revenue                                                                                                               | One engine and six starter templates. New kinds of business ship as blueprints, never as custom code.                                                                                   |
| SMB churn                          | Median SMB SaaS churn is [about 4.7% a month](https://www.smbs.com/statistics/saas-churn-rate), close to half of customers lost each year                         | Annual plans (the same source says they cut churn about 40%), daily use through operational workflows (sales, jobs, rent, payroll), and switching cost from data and compliance history |
| Low price ceiling                  | Local business software is cheap; POS, for example, sells for [KES 1,500–5,000 a month per outlet](https://paybillke.com/guides/mpesa-pos-integration-kenya-2026) | Keep AI and hosting costs per tenant tiny. Earn extra from add-ons, the marketplace and partner implementation.                                                                         |
| AI builds something wrong          | A broken stock or tax rule costs the owner money                                                                                                                  | AI only edits metadata. Every change is type-checked, tested against scenarios, previewed and reversible.                                                                               |
| Owners can’t explain their process | Shallow prompts give shallow systems                                                                                                                              | Start from the closest template. The AI interviews and proposes defaults instead of waiting for a full spec.                                                                            |
| Bigger players copy us             | Zoho or Odoo add Kenya features                                                                                                                                   | Local depth they won’t prioritise: eTIMS, M-Pesa, offline, Swahili, WhatsApp, local partners                                                                                            |
| Data protection                    | Kenya’s DPA requires registering with the ODPC and limits some offshore hosting, especially health and education data                                             | Register as a data processor. Offer in-country hosting for regulated verticals and require in-country hosting for clinic and school workspaces.                                         |
| Compliance changes                 | eTIMS rules and integrations change often                                                                                                                         | Keep tax as an isolated, versioned block that partners can update                                                                                                                       |

## What we must have to win

**Ten capabilities, in priority order. The first five are the moat. The rest are table stakes.**

### Moat

1. **Business blocks with built-in rules.** Double-entry ledger, stock movements (FIFO or average cost), price lists and discounts, tax, payments, payroll, bookings, leases. The AI connects them and never re-creates accounting logic.
2. **A blueprint the owner can read.** The AI writes and keeps a short plain-language description of entities, rules and example scenarios. Every change shows up as an edit to the blueprint.
3. **Rules as readable decision models.** Validations, formulas, pricing, tax and approval routing are ZEN decision tables and expressions. They’re checked against the data model before saving and shown to the owner as plain sentences.
4. **Scenario tests and a sandbox.** Every blueprint scenario becomes an automatic test, run on a copy with fake data and rerun after every change. Results are shown as stories, like “Customer pays half by M-Pesa, returns 1 item → balance KSh 1,200 ✓”.
5. **Layered customization with one change pipeline.** Owner edits, AI edits, module installs and module upgrades all go through the same checks, database plan, sandbox, tests, preview, versioned apply and rollback.

### Kenya depth

6. **Compliance and payments built in.** eTIMS (OSCU/VSCU), M-Pesa through Daraja (STK Push, C2B, B2C, reconciliation), statutory payroll deductions, receipts printed or sent by WhatsApp.
7. **Offline-first mobile.** Field jobs, sales, collections and stock counts keep working without internet and sync later.

### Table stakes (Twenty-level)

8. **Views and layouts.** Table, kanban, calendar, timeline, dashboards, forms, portals, all configurable and publishable to the marketplace.
9. **Agents and automations.** Triggers, schedules, approvals, waits and AI steps, all running on a durable workflow engine with permissions enforced.
10. **Developer platform.** REST and GraphQL APIs, webhooks, an MCP server, OAuth connections, an SDK for code apps that run in a sandbox, and marketplace payouts.

Another vendor can copy any single feature. What’s hard to copy is having 1 to 5 working together, plus the Kenya depth.

## Use cases

**Every row below is a template or blueprint built on the same blocks. Launch with six starter templates plus a blank workspace, and let the AI adapt them to each business.**

| Area                  | Example businesses                                 | What the AI builds                                          | Shared blocks                                     | Type                                |
| --------------------- | -------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------- | ----------------------------------- |
| Sales and CRM         | Agencies, B2B suppliers, training firms            | Leads, pipeline, quotes, follow-ups, invoices               | Contacts, pipeline, documents, ledger, payments   | Starter template                    |
| Property management   | Landlords, estate agents, managers of 10–200 units | Buildings, units, leases, rent schedules, arrears, repairs  | Recurring billing, payments, ledger, tickets      | Starter template                    |
| Service jobs          | Cleaning, repairs, installers, car hire            | Jobs, quotes, staff scheduling, job cards, invoices         | Bookings, tasks, payments, ledger, mobile offline | Starter template                    |
| Inventory and sales   | Shops, wholesalers, distributors                   | Products, stock, orders, credit limits, sales points        | Stock, price lists, ledger, tax, payments         | Starter template                    |
| HR and payroll        | Any business with staff                            | Employees, leave, attendance, payroll, payslips             | People, approvals, payroll, ledger                | Starter template                    |
| Finance and approvals | NGOs, project teams, small companies               | Budgets, expense claims, purchase requests, approvals       | Approvals, ledger, documents, tax                 | Starter template                    |
| Projects              | Construction, events, consultancies                | Projects, milestones, timesheets, costs vs budget           | Tasks, time, ledger                               | Blueprint                           |
| Restaurants           | Cafés, small restaurants                           | Menu, recipes with stock deduction, tables, kitchen tickets | Stock, sales, tax, payments                       | Blueprint                           |
| Schools               | Private schools, training centres                  | Students, fees, term billing, reports                       | Recurring billing, payments, documents            | Blueprint (data rules apply)        |
| Clinics               | Outpatient clinics                                 | Patients, appointments, billing                             | Bookings, billing, payments                       | Blueprint (health data rules apply) |
| SACCOs and chamas     | Savings groups                                     | Members, contributions, loans, interest                     | Ledger, recurring billing, approvals              | Blueprint (regulated)               |
| Anything else         | Any process the owner can describe                 | Whatever the conversation produces                          | Generic blocks plus any business block            | Blank workspace, always             |

The AI picks the closest template or starts blank, then reshapes it. Builders can save what they make as new blueprints and publish them to the marketplace, which is how coverage grows past what we build ourselves.

A landlord example: “I have 3 buildings, tenants pay rent by paybill using their house number.” The AI picks the property blueprint, creates Buildings → Units → Leases, and maps the paybill account number to the unit. It adds a late-fee rule and a monthly arrears reminder by SMS or WhatsApp, and tests the scenario “tenant pays half on the 10th” before going live.

## How logic, modules and customizations work

**Every customization is data in a layered metadata model. No user, AI or module ever edits another layer’s definitions directly.** Microsoft Dataverse, Salesforce, ERPNext, Odoo and SAP all solve upgrade-safe customization this way, each with its own details.

### What the leading platforms do

| Platform                                                                                                                                                                                        | How it handles customization                                                                                                                                                                                                                                                                                                            | What we take                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| [Microsoft Dataverse](https://learn.microsoft.com/power-platform/alm/solution-layers-alm)                                                                                                       | Components sit in layers: a system layer at the base, each installed solution stacked in install order, and the customer’s own changes on top. The top layer wins, except forms and site maps, which merge. Uninstalling a solution reveals the layer below.                                                                            | A layer stack for every component, with merge rules for views and forms |
| [Salesforce](https://developer.salesforce.com/docs/platform/pkg2-dev/guide/packaging-packageable-components.html)                                                                               | Managed packages with namespaces. Each property has a manageability rule: some only the package developer can change, others the customer can change and upgrades keep. [Protected components](https://developer.salesforce.com/docs/platform/pkg1-dev/guide/packaging-protected-components.html) can’t be referenced by customer code. | Ownership rules per property, namespaces and protected internals        |
| [ERPNext / Frappe](https://docs.frappe.io/framework/user/en/basics/doctypes/customize)                                                                                                          | Custom Field and Property Setter records stored in the database and applied over the standard DocType at runtime. [doc\_events](https://docs.frappe.io/framework-git/server-side/hooks) let one app react to another app’s documents without changing them.                                                                             | Customizations as overlay records, and event hooks                      |
| [Odoo](https://www.odoo.com/documentation/18.0/developer/tutorials/server_framework_101/12_inheritance.html)                                                                                    | A module can add fields, overrides and constraints to another module’s model. Child views are applied on top of parent views and can add or remove content.                                                                                                                                                                             | Modules extend shared objects, and views are patched rather than copied |
| [SAP clean core](https://learning.sap.com/courses/practicing-clean-core-extensibility-for-sap-s-4hana-cloud/explaining-extensibility-model-best-practices_e290f382-800e-40ef-a203-85a13115f487) | Extensions may use only released APIs and extension points, which carry stability contracts. Key users pick from released extension points to add custom logic.                                                                                                                                                                         | Versioned extension points, so the core never gets modified             |
| [Shopify Functions](https://shopify.engineering/javascript-in-webassembly-for-shopify-functions)                                                                                                | Partner logic runs as WebAssembly: sandboxed, resource-limited and [deterministic](https://gadget.dev/blog/understanding-shopify-functions-part-2).                                                                                                                                                                                     | Custom code as Wasm, attached only at extension points                  |

### Our model

1. **A layer stack for every component.** Platform layer → module layers in dependency order → tenant layer (changes by the owner, the AI or a builder). The runtime reads the resolved result. The top layer wins for each property, while views, forms and menus merge element by element using stable IDs. Removing a module removes its layer and reveals whatever was below.
2. **Ownership per property.** Module authors mark every property as locked, customizable, or tenant-owned. Ledger balancing, tax calculation and stock valuation are locked. Labels, layouts, defaults and extra validations are customizable. Tenant-owned changes survive module upgrades.
3. **Released extension points.** Each module publishes versioned hooks:
   - before validate
   - on status change
   - after commit (events)
   - calculation slots (price, tax, payroll earning, commission)
   - UI slots

   Custom logic attaches only at these points. A module’s internals are protected and can’t be referenced.

4. **Shared core objects, extended rather than copied.** Party, Item, Account, Document, Payment, Location, Person and Asset are shared by every module. Modules add namespaced fields and relations to them (`payroll.taxBand`) instead of creating duplicates. So a tenant in the property module and a customer in CRM can be the same Party.
5. **Events with delivery guarantees.** Every committed change writes its events to an outbox table in the same PostgreSQL transaction. A relay delivers them to subscribers on the durable runner, and an inbox table drops duplicates. Modules communicate only through events and extension points, never through each other’s internals.
6. **Contracts and dependencies.** Each module’s manifest declares what it provides and requires, with version ranges. Breaking a contract means a new major version.

### Each kind of logic has one format

| Logic                                                            | Format and engine                             | Why                                                                                            |
| ---------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Decisions, formulas, validations, pricing, tax, approval routing | ZEN decision models (tables and expressions)  | Business users can read them, and the same rules run on the server, in the browser and offline |
| Record status flows                                              | XState statecharts stored as JSON             | Edited visually, stored as data, run on client and server                                      |
| Multi-step automations and agents                                | Workflow definitions run on Restate           | Durable waits, retries and approvals                                                           |
| Access rules                                                     | OpenFGA relationships and roles               | Record-level sharing, and agents limited to the user’s permissions                             |
| Custom code (rare)                                               | Wasm through Extism, at extension points only | Sandboxed, resource-limited, and the same module runs everywhere                               |

All five are stored as data. The AI, the visual editors and the plain-sentence view all edit the same thing, so the owner can always see and change whatever the AI built.

### One pipeline for every change

It doesn’t matter whether the change comes from the owner, the AI, a builder, a module install or a module upgrade:

1. **Change set:** a diff against the current resolved metadata.
2. **Static checks:** types, references and permissions. Changes to locked properties are refused.
3. **Database plan:** Atlas computes the schema migration and flags destructive changes and data-loss risks.
4. **Sandbox:** the change is applied to a copy of the workspace with sample data.
5. **Tests:** blueprint scenarios plus the test suites of every installed module.
6. **Preview:** a plain-language summary of what changes, what data moves and what’s at risk.
7. **Apply:** atomically, creating a new metadata version.
8. **Rollback:** to any earlier version, with data migrations reversed or restored from a snapshot.

### Installing, upgrading and removing modules

- **Install.** The planner resolves dependencies, attaches the module to the shared core objects, builds the change set and runs the pipeline. An install either completes fully or changes nothing.
- **Overlap with the owner’s own objects.** AI schema matching compares the workspace’s custom objects with the module’s objects by names, fields and sample data. It then proposes one of three options: merge (move the records into the module’s object with a field mapping and a dry run), link (relate the two) or keep separate. The owner chooses, and the pipeline does the work.
- **Upgrade.** Each property is compared three ways: old module version, new module version and tenant layer. Properties the tenant never touched upgrade automatically, and tenant-owned ones are kept. Where both sides changed, the conflict is shown with an AI explanation and recommendation, and tests confirm the result.
- **Uninstall.** The module’s layer is removed, and its data is archived and exportable, never silently dropped.

Example: a landlord built a custom “Tenants” object, then installs the property module. Matching proposes merging Tenants into the module’s tenant role on Party, mapping each field and showing a dry run of 140 records moving. After approval, the property module’s rent, arrears and receipt logic applies to the landlord’s existing data.

## Technology

**The platform is TypeScript on a NestJS modular monolith over PostgreSQL, with Rust where logic must run identically on the server and on offline devices.** Every component below is part of the system from the start. Each one was chosen because the system needs it, not because a team already knows it.

### What the system needs

1. Schemas that change at runtime: tenants add objects and fields without us deploying code.
2. Correct money and stock: transactions, constraints and audit trails.
3. User and AI-written logic that can’t crash or hack the server.
4. Long-running processes such as approvals, reminders and retries that survive restarts.
5. Offline mobile work that syncs safely.
6. One block and app SDK that marketplace developers can learn quickly.
7. An AI layer that changes the system only through typed, validated operations.

_Diagram: The AI changes metadata; tested blocks run the business (architecture · clients, AI composer, metadata engine, runtime, data)_

The AI composer reaches the system only through metadata operations. Day-to-day work like sales, payments and stock runs on deterministic blocks, so AI cost stays at build time.

### Stack decisions

| Layer                  | Choice                                                                                                                                                                 | Why this fits the system                                                                                                                                                                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core language          | TypeScript (platform, UI, SDK). Rust (rules engine core, Wasm runtime, calculation kernel)                                                                             | One type system shared by metadata, API, UI, SDK and AI tool schemas. Rust where a single compiled copy of the logic must run on the server, in the browser and on offline devices.                                                                        |
| Backend                | NestJS modular monolith                                                                                                                                                | Modules map to business domains. One deployable keeps the ledger, stock and billing in a single transaction, with no distributed transactions.                                                                                                             |
| Database               | PostgreSQL. Shared typed tables for core objects with `tenant_id` and RLS, plus per-tenant schemas for custom objects                                                  | Transactions and constraints for money and stock. Core migrations run once for everyone, and custom objects stay isolated per tenant, the case [PlanetScale](https://planetscale.com/blog/approaches-to-tenancy-in-postgres) names for per-tenant schemas. |
| Metadata engine        | Our own layered metadata registry (see the section above)                                                                                                              | The heart of the product. It produces DDL, the API, forms, AI tools and the resolved runtime from one layered definition.                                                                                                                                  |
| Schema changes         | [Atlas](https://atlasgo.io/declarative/apply)                                                                                                                          | Turns a desired schema into a migration plan and flags destructive changes and data-loss risks, so every metadata change gets a safe database plan with a dry run.                                                                                         |
| Rules and decisions    | [GoRules ZEN Engine](https://github.com/gorules/zen)                                                                                                                   | Decision tables and expressions business users can read. The Rust core runs in Node and as [WASM](https://unpkg.com/@gorules/zen-engine@2.1.12/README.md), so the same rules run online and offline.                                                       |
| Status flows           | [XState](https://prod.stately.ai/docs/xstate/v6/serialization) statecharts stored as JSON                                                                              | Each status flow is data you can store, edit visually and run again, in both the UI and the backend.                                                                                                                                                       |
| Automations and agents | [Restate](https://resources.rework.com/tools/ai-data-infra/temporal-vs-inngest-vs-restate) durable execution                                                           | Waits, approvals, retries and agent steps survive crashes and restarts.                                                                                                                                                                                    |
| Events between modules | Transactional outbox and inbox in PostgreSQL                                                                                                                           | Events are written in the [same transaction as the data](https://microservices.io/patterns/data/transactional-outbox). An inbox table makes each handler process an event [exactly once](https://github.com/Zehelein/pg-transactional-outbox).             |
| Permissions            | [OpenFGA](https://auth0.com/blog/rebac-abac-openfga-cedar/) (relationship-based, Zanzibar model)                                                                       | Roles scoped per tenant, record-level sharing, and AI agents limited to the permissions of the user they act for.                                                                                                                                          |
| Custom code            | WebAssembly through [Extism](https://github.com/extism/extism), at extension points only                                                                               | Sandboxed and isolated from host memory, with resource limits. The same module runs on the server and in the browser, the model [Shopify Functions](https://shopify.engineering/javascript-in-webassembly-for-shopify-functions) uses for partner logic.   |
| Offline                | [PowerSync](https://www.powersync.com/blog/offline-first-apps-made-simple-supabase-powersync) with SQLite on the device, plus ZEN and the Rust kernel compiled to WASM | Two-way sync with offline writes, and offline calculations that match the server exactly.                                                                                                                                                                  |
| Front end              | React + TypeScript (web, PWA). React Native / Expo (mobile)                                                                                                            | One language and shared components. Marketplace views are sandboxed components.                                                                                                                                                                            |
| AI layer               | Model-agnostic gateway. AI acts only through change sets on metadata, also exposed over MCP                                                                            | The AI never writes SQL or application code. Every action goes through the change pipeline.                                                                                                                                                                |
| Payments and tax       | Daraja (STK Push, C2B, B2C, status) and eTIMS (OSCU/VSCU), packaged as modules                                                                                         | Compliance changes often, so these ship and upgrade like any other module.                                                                                                                                                                                 |
| Reporting              | PostgreSQL for operational reports. ClickHouse fed from the event stream for dashboards over long histories                                                            | Live reports stay correct, and heavy analytics don’t load the transactional database.                                                                                                                                                                      |

### Where Rust is used

Rust is in the system from the start, in three places:

1. **ZEN Engine.** Its core is Rust, and we embed it through its Node binding and its WASM build.
2. **The Wasm runtime under Extism**, which runs marketplace and custom code.
3. **Our calculation kernel.** Tax, pricing, discounts and stock costing are written once in Rust and compiled to a native Node module and to WASM. A receipt issued offline therefore matches the server to the cent.

Everything else is TypeScript, so one team can work across the platform, the UI and the SDK.

## Business model

**Price per business in shillings, not per seat in dollars. Earn more from add-ons, the marketplace and partners.** These are proposed figures, anchored to local prices: [AmisiERP](https://www.positioniseverything.net/tools/amisierp/) charges KES 2,500–6,900 a month and [Moneta POS](https://moneta-pay-website.pages.dev/kenya-restaurant-pos) KES 2,500.

| Plan     | Proposed price    | Includes                                                           |
| -------- | ----------------- | ------------------------------------------------------------------ |
| Free     | KES 0             | 1 user, 1 starter template, AI building with a daily cap           |
| Biashara | KES 2,500 a month | 3 users, eTIMS, M-Pesa reconciliation, 1 blueprint, scenario tests |
| Pro      | KES 6,500 a month | 10 users, multi-branch, all blueprints, offline devices, API       |
| Business | Custom            | Multi-branch, in-country hosting, SSO, partner support             |

Other revenue:

- **Annual billing** at 2 months free, to cut churn.
- **Marketplace:** 20–30% of paid views, blocks and blueprints.
- **Partners:** accountants and implementers resell, set up and earn recurring commission. They also become our sales force.
- **Usage add-ons:** extra AI agent runs, SMS and WhatsApp messages, extra devices.

Unit economics to protect: AI and hosting cost per Biashara tenant should stay under about 15% of its price. Building with the AI should be heavy but rare, and running the system should be cheap, deterministic block execution.

## Build plan

**The platform is built and launched as one system. The eight workstreams below run in parallel, and all of them are in the launch scope.**

1. **Metadata and layering engine:** layers, ownership rules, extension points, the change pipeline, versioning and rollback.
2. **Runtime engines:** ZEN rules, XState flows, Restate workflows, the outbox and inbox, OpenFGA permissions, the Extism Wasm host and the Rust calculation kernel.
3. **Core objects and business modules:** Party, Item, Account, Document, Payment, Location, Person and Asset, plus ledger, stock, billing, payroll, approvals and documents.
4. **Compliance and messaging modules:** eTIMS, M-Pesa Daraja, WhatsApp and SMS.
5. **AI composer:** interview, blueprint, change sets, AI schema matching, scenario tests, and a test set of 100 real business descriptions run every week.
6. **Apps:** web app and offline mobile app.
7. **Marketplace and SDK:** module manifests, publishing, review, the install planner and payouts.
8. **Starter templates:** sales and CRM, property, service jobs, inventory and sales, HR and payroll, finance and approvals.

Proposed launch criteria (all must hold):

- Each starter template passes its full scenario test suite.
- The AI builds a working, tested system for at least 80 of the 100 business descriptions.
- Install, upgrade and uninstall work end to end for every first-party module, including on workspaces that already have customizations.
- Offline sync and offline calculations match the server on every test case.
- An external security review of tenant isolation and the Wasm sandbox has been completed.

After launch, the kill criteria in the verdict decide whether to continue.

## Sources

- [Airtable relaunch as AI-native platform with Omni](https://airtable.com/newsroom/introducing-the-ai-native-airtable)
- [Airtable pricing 2026 (Softr blog)](https://www.softr.io/blog/airtable-pricing)
- [Bending Spoons to buy Airtable for $1.28B (TechCrunch)](https://techcrunch.com/2026/08/04/bending-spoons-to-buy-airtable-for-1-28b)
- [Bending Spoons buys Airtable: ARR and usage (AlternativeTo)](https://alternativeto.net/news/2026/8/bending-spoons-buys-airtable-for-1-3b/)
- [Introducing Softr AI](https://www.softr.io/blog/introducing-softr-ai)
- [Softr pricing, verified Oct 2026 (Toolradar)](https://toolradar.com/tools/softr/pricing.md)
- [Zoho Creator: Zia App Builder plan mode](https://help.zoho.com/portal/en/kb/creator/developer-guide/creating-applications/create-applications/articles/creating-applications-using-plan-mode-with-zia-app-builder)
- [Twenty architecture](https://www.mintlify.com/twentyhq/twenty/developers/architecture)
- [Twenty apps docs](https://docs.twenty.com/getting-started/core-concepts/apps)
- [Twenty metadata engine source tour](https://pyshine.com/Twenty-Metadata-Engine-Source-Tour/)
- [Frappe framework: why metadata-driven](https://docs.frappe.io/framework-git)
- [Frappe Starter Pack pricing](https://frappe.io/starter-pack)
- [Odoo AI features](https://www.odoo.com/app/artificial-intelligence-features)
- [Runik AI (Dynamic Business)](https://dynamicbusiness.com/ai-tools/runik-ai-business-management-platform.html)
- [AmisiERP review](https://www.positioniseverything.net/tools/amisierp/)
- [M-PESA POS integration Kenya 2026 (PaybillKE)](https://paybillke.com/guides/mpesa-pos-integration-kenya-2026)
- [Mordor Intelligence: low-code market](https://www.mordorintelligence.com/industry-reports/low-code-development-platform-market)
- [Fortune Business Insights: low-code market](https://www.fortunebusinessinsights.com/industry-reports/skincare-products-market-102972)
- [KNBS MSME count (The Star)](https://www.the-star.co.ke/news/realtime/2022-12-15-cybercrime-and-costs-slow-smes-adoption-of-technology-in-kenya)
- [Visa Pay and Get Paid 2026, Kenya (AllAfrica)](https://allafrica.com/stories/202611030294.html)
- [KPMG: eTIMS and 2026 return validation](https://assets.kpmg.com/content/dam/kpmgsites/ke/pdf/thought_leaderships/tax/2026/eTIMS.pdf.coredownload.inline.pdf)
- [KRA to connect M-PESA and banks to eTIMS (TechTrendsKE)](https://techtrendske.co.ke/2026/12/14/kra-etims-integration-mobile-money-banks/)
- [SMB SaaS churn benchmarks (SMBs.com)](https://www.smbs.com/statistics/saas-churn-rate)
- [Vibe-coded app vulnerabilities (Rocket)](https://www.rocket.new/blog/vibe-coding-production-failures-what-breaks-in-production)
- [Temporal vs Inngest vs Restate (Rework)](https://resources.rework.com/tools/ai-data-infra/temporal-vs-inngest-vs-restate)
- [PowerSync: offline-first apps](https://www.powersync.com/blog/offline-first-apps-made-simple-supabase-powersync)
- [PlanetScale: approaches to tenancy in Postgres](https://planetscale.com/blog/approaches-to-tenancy-in-postgres)
- [Chambers: Kenya cloud computing 2026](https://chambers.com/practice-guides/guides/cloud-computing-2026/kenya/law-and-practice)
- [ODPC guidance note on cross-border data transfers](https://www.odpc.go.ke/wp-content/uploads/2026/04/Guidance-Note-on-Cross-border-Data-Transfers.pdf)

* [Microsoft Dataverse: solution layers](https://learn.microsoft.com/power-platform/alm/solution-layers-alm)
* [Salesforce: components in second-generation managed packages](https://developer.salesforce.com/docs/platform/pkg2-dev/guide/packaging-packageable-components.html)
* [Salesforce: protected components](https://developer.salesforce.com/docs/platform/pkg1-dev/guide/packaging-protected-components.html)
* [Salesforce multitenant architecture](https://architect.salesforce.com/fundamentals/platform-multitenant-architecture)
* [Frappe: customizing DocTypes](https://docs.frappe.io/framework/user/en/basics/doctypes/customize)
* [Frappe: hooks](https://docs.frappe.io/framework-git/server-side/hooks)
* [Odoo: inheritance tutorial](https://www.odoo.com/documentation/18.0/developer/tutorials/server_framework_101/12_inheritance.html)
* [SAP: clean core extensibility best practices](https://learning.sap.com/courses/practicing-clean-core-extensibility-for-sap-s-4hana-cloud/explaining-extensibility-model-best-practices_e290f382-800e-40ef-a203-85a13115f487)
* [Shopify: JavaScript in WebAssembly for Shopify Functions](https://shopify.engineering/javascript-in-webassembly-for-shopify-functions)
* [GoRules ZEN Engine](https://github.com/gorules/zen)
* [XState v6: serialization](https://prod.stately.ai/docs/xstate/v6/serialization)
* [Extism](https://github.com/extism/extism)
* [Atlas: declarative schema migrations](https://atlasgo.io/declarative/apply)
* [Auth0: ReBAC and ABAC through OpenFGA and Cedar](https://auth0.com/blog/rebac-abac-openfga-cedar/)
* [Transactional outbox pattern (microservices.io)](https://microservices.io/patterns/data/transactional-outbox)
* [pg-transactional-outbox](https://github.com/Zehelein/pg-transactional-outbox)
