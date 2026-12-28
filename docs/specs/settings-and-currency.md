# Settings, currencies and report colours

Status: built (2026-12-24). Decisions: ADR 0025 (settings) and ADR 0026 (currencies and rates).
The owner agreed the design on 2026-12-24: one workspace is one company, conversion is opt-in per
money field and reports always show the workspace currency, rates come from Frankfurter, and people
see the workspace's formats unless they choose their own.

## 1. What established tools do

- Odoo keeps company settings (name, address, logo, currency, fiscal year) on the company. Each user
  has their own language and time zone. Each app adds its own settings page, for example
  Accounting's default accounts and numbering. Its main currency follows the company's country.
  Rates are updated manually or automatically from a bank's web service, by default the European
  Central Bank, daily, weekly or monthly. A foreign-currency transaction keeps both amounts, and
  gains or losses on exchange go to configured accounts.
- ERPNext keeps "Global Defaults" (company, currency, fiscal year) and "System Settings" (date and
  number formats, time zone). Users can override language and time zone. A "Currency Exchange"
  list holds dated rates. Each document stores its conversion rate and base amounts beside the
  amounts in the document currency.
- The reference CRM has workspace settings (name, logo) and per-member preferences (colour scheme,
  date and time format, number format, time zone). Members' preferences change only what they see.

What this means here: three scopes, workspace, person and module. A workspace setting with business
meaning (currency, fiscal year, numbering) is only ever the workspace's. A person can change how
things look to them, never what they mean.

## 2. Tenancy

One deployment serves every workspace. A workspace is one company, and its records live in their
own Postgres schema. Shared platform tables carry `tenant_id` behind row-level security. People are
accounts that can belong to several workspaces, with a role in each. Settings follow that shape:

| Scope     | Stored                                                                                    | Who changes it                                            |
| --------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Workspace | `ew.tenants.settings` (jsonb, checked by `workspaceSettingsSchema`) and `ew.tenants.logo` | people with `manageMetadata`                              |
| Person    | `ew.user_preferences` (one row per account, all workspaces)                               | the person                                                |
| Module    | a `settings` component; its values are the tenant layer's patches                         | people with `manageMetadata`, through the change pipeline |

## 3. Workspace settings

```
business:  legalName?, tradingName?, email?, phone?, website?,
           address?: { line1?, line2?, city?, region?, postalCode?, country? },
           taxNumber?, registrationNumber?
locale:    country? (ISO 3166 two letters), timeZone, baseCurrency (ISO 4217),
           currencies: other currencies in use (up to 30),
           dateFormat: DD/MM/YYYY | MM/DD/YYYY | YYYY-MM-DD | D MMM YYYY
           timeFormat: 24h | 12h
           numberFormat: 1,234.56 | 1.234,56 | 1 234,56 | 1'234.56
           weekStart: monday | sunday | saturday
           fiscalYearStart: MM-DD (default 01-01)
branding:  accent? (#rrggbb), palette (section 6), pins (value → colour, up to 100)
logo:      PNG, JPEG or WebP, at most 256 KB. SVG is refused because it can carry script.
```

- `workspace.settings` returns all of it. `workspace.update` takes a partial change and checks the
  whole result. `workspace.setLogo` and `workspace.removeLogo` handle the logo.
  `workspace.setTimeZone` stays as a shortcut.
- The base currency can change only while no record holds a converted amount. After that, the
  command says which object holds one. Changing it later would mean revaluing the books, which is a
  decision for Accounting, not a setting.
- A new workspace starts with base currency USD, `DD/MM/YYYY`, `24h`, `1,234.56`, a Monday week
  start and a fiscal year starting on 01-01. Setup asks for the country and fills sensible values
  for it (KE: KES, Africa/Nairobi).
- Formulas, workflows and models read workspace settings by name, as `workspace.<key>`:
  `baseCurrency`, `timeZone`, `country`, `fiscalYearStart`, `legalName`, `tradingName`, `email`,
  `phone`, `taxNumber`.

## 4. Personal preferences

```
theme: system | light | dark
dateFormat?, timeFormat?, numberFormat?, weekStart?   (unset: the workspace's)
```

`me.preferences` reads them and `me.setPreferences` changes them. They change only how things are
shown to the person: stored values, reports, exports and documents sent to others use the
workspace's formats.

## 5. Module settings

A module declares its settings as one component:

```
settings:<module>
  label, description?
  elements: [ { id, label, description?, group?,
                type: text | number | boolean | select | date | currency | record | pattern,
                options? (select), target? (record: an object key),
                default?, value?, required? } ]
```

- The value a workspace chooses is a tenant-layer patch of that element (`{ id, value }`). Values
  go through the change pipeline, so they are checked, versioned, can be rolled back, and the AI
  can change them the same way people do. When the module upgrades, the workspace's values stay.
- Checks: ids are unique; `default` and `value` fit the type; a `select` value is one of its
  options; a `pattern` holds exactly one number run, like a sequence pattern; a `record` target is
  an object of the workspace.
- `settings.list` gives every settings component with effective values. `settings.set` changes one
  value as a checked change.
- Reading settings by name: `<module>.<element>`, for example `accounting.invoiceNumbering`.
  - **Models** map inputs to settings, as they already map inputs to days and aggregates:
    `settings: { baseCurrency: "workspace.baseCurrency" }`. The platform fills the input when the
    model runs. Scenarios fill it from the setting's default.
  - **Sequences** can take their pattern from a setting: `sequence.patternSetting:
"accounting.invoiceNumbering"`, where `pattern` stays the fallback. The Settings page shows
    numbering next to the module's other settings.

## 6. Report colours

- **Slots.** A palette is eight series colours, a sequential pair (low, high), a diverging triple
  (low, middle, high) and good, neutral and bad. Each slot has a light and a dark value. A palette
  given as hex values uses the same colour in both modes, with a contrast warning (below).
- **Presets.** EpochWeave (the default, the current chart tokens); Colour-blind safe (Okabe–Ito);
  Calm; High contrast; Single hue (shades of the accent); Brand (the accent plus its neighbours on
  the colour wheel).
- **Three levels.** Workspace (`branding.palette`), report (`palette` on the report), block
  (`colors` on the block: a series list, or a pair or triple for heatmaps and calendars). Each level
  falls back to the one above.
- **Stable colours.**
  - A dimension on a select or status field takes each option's own colour, so "Paid" looks the
    same everywhere.
  - A pinned value (`branding.pins`, for example a product line or a region) takes its pin.
  - Everything else takes series colours in order.
- **Custom colours.** Hex values are allowed. The editor warns when a colour has less than 3:1
  contrast against the card in light or dark mode (WCAG's level for graphics). It does not refuse
  the colour, because brand colours sometimes have to win.
- **App theme.** The workspace accent colours every control: buttons, tabs, chosen options, links and
  the focus ring, and the first series of the default palette. Text on the accent is black or white,
  whichever contrasts more; where the accent itself could not be read (text, lines, dark mode) the
  nearest shade that can is used. Yellow is only for a stage under way and for what waits on someone.
  Without an accent buttons and tabs are slate, and links and the sidebar's marks amber. Each person picks light, dark or system.

## 7. Currencies and exchange rates

### Money

A money value is `{ amount, currency }`, and so are the record values that hold one. One document
uses one currency: its lines use the document's currency.

### Conversion on a money field

```
field props:  convert?: { date?: <date or date-time field> }    (default: the day it was created)
```

A money field marked `convert` gets two companion fields, added by the platform. They behave like
any other field (views, filters, the API, reports):

- `<key>Rate`: decimal, six places, editable. The rate from the field's currency to the base
  currency, on the conversion date. It is filled when empty, and again when the currency or the
  date changes. A person can type their own rate, and it stays until the currency or the date
  changes.
- `<key>Base`: money, read-only. The amount times the rate, rounded half-up to the base currency's
  minor unit (two places, or none for currencies such as JPY or UGX).

When the currency is the base currency, the rate is 1. A locked record keeps the rate it had, so a
posted invoice never moves. A save that needs a rate the workspace does not have is refused with
the reason, for example: "No USD → KES rate on or before 2026-12-24. Add one in Settings >
Currencies."

### Rates

- `ew.exchange_rates` holds rates fetched for everyone: provider, from, to, day, rate. It is not
  tenant data: published reference rates are the same for every workspace.
- `ew.tenant_rates` holds rates a workspace types itself. Each row has a day, a rate, a note, who
  set it and when, and is protected by row-level security.
- The rate for a pair on a day is the newest rate on or before that day. A workspace rate wins over
  a fetched rate on the same day. If only the opposite pair exists, the platform uses 1 divided by
  that rate, to twelve places.
- One SQL function, `ew.fx_rate(from, to, day)`, answers this. It is used for one save, and for
  every row of a report inside the same query, so there is never one lookup per record.
- **Fetching.** The worker fetches once a day (and at start-up when today is missing) every
  currency the provider has, against each base currency in use: one request per base currency.
  No currency needs setting up first; the workspace has no list of "other currencies". It uses Frankfurter
  (`api.frankfurter.dev/v2/rates?base=USD&quotes=KES,...`): free, no key, open source, can be
  self-hosted, and blends reference rates from central banks, including the Central Bank of
  Kenya for KES. The operator sets `FX_PROVIDER_URL` (default the public API) or `FX_FETCH=off`. A
  failed fetch retries with back-off and never blocks saves: the newest earlier rate applies. The
  Settings page shows each rate's day and source.
- Commands: `rates.list` (pairs in use with the latest rate, source and day), `rates.history`,
  `rates.set` (a workspace rate for a day), `rates.remove`, and `rates.refresh` (fetch now, limited
  to once a minute per workspace).

### Reports

Reports always show the workspace currency:

- A measure over a converted field adds up its `Base` companion.
- A measure over money that is not converted is converted inside the query at the rate on the
  dataset's date (or the record's creation day), so mixed currencies still add up.
- A missing rate stops the report with the same message as a save.
- A table of records still shows each amount in its own currency. A column can show the base
  amount instead.

### Accounting

- The company currency is `workspace.baseCurrency`, no longer a model parameter.
- Invoices and bills can be in any currency. Their totals are converted at the document's rate
  (`totalRate`, shown and changeable on the document while it is a draft).
- Journal lines take the market rate for the entry date unless a rate is typed.
- Paying a foreign invoice at a different rate posts the difference to the exchange gain or loss
  account, as realised gain or loss.
- Revaluing open foreign balances at month end (unrealised gain or loss) stays in phase D2.

## 8. Settings page

Settings gains:

- Workspace: Business, Regional, Branding.
- My preferences.
- Currencies: base currency, currencies in use, rates with their source and history, an "Add a
  rate" form and a "Refresh" button.
- Modules: one page per module with settings, numbering included.

Every page saves as soon as a value is valid, with a short confirmation.

## 9. Acceptance

1. Business details, formats, base currency, accent and logo save and come back, and an invalid
   value is refused with the field named.
2. A person who picks `MM/DD/YYYY` sees dates that way, while other members still see the
   workspace's format.
3. A module's setting changes through the pipeline, survives a module upgrade, and a model reading
   it sees the new value.
4. Invoice numbers follow the pattern set in Settings > Modules > Accounting.
5. A USD invoice in a KES workspace stores the rate and the KES total. A typed rate stays. Changing
   the currency refreshes the rate.
6. A report summing invoices in USD and KES shows one KES total that equals the sum of the base
   amounts. A missing rate is refused with the pair and the day.
7. Rates fetched from a stub provider land in `ew.exchange_rates`. A workspace rate on the same day
   wins, and the inverse pair is used when needed.
8. The base currency refuses to change once a converted amount exists.
9. Report colours follow workspace, report and block in that order. A status dimension uses its
   option colours. Pins win.
