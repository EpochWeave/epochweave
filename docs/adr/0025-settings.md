# 0025. Settings in three scopes: workspace, person and module

Date: 2026-12-24. Status: accepted (design agreed with the owner on 2026-12-24).

## Context

The workspace had two settings, its name and time zone. Modules wrote values such as the company
currency into their own models, and nothing let a module offer settings (numbering, default
accounts) that a workspace could change. Report colours, the app theme and the logo had nowhere to
live.

## Decision

- One deployment, one workspace per company (spec: docs/specs/settings-and-currency.md).
- **Workspace settings** (business details, regional formats, base currency, fiscal year, branding
  and report palette) are one checked JSON document on the tenant row, plus the logo. People who
  manage metadata change them.
- **Personal preferences** (theme, date, time and number formats, week start) belong to the account
  and change only what that person sees.
- **Module settings** are a new component type, `settings:<module>`, whose elements are typed
  settings with defaults. A workspace's values are tenant-layer patches, so they go through the
  change pipeline and survive upgrades like every other customization.
- Logic reads settings by name: models map inputs to settings (`settings: { input: "workspace.baseCurrency" }`),
  sequences can take their pattern from a setting. No module hardcodes a value a workspace may
  want to change.

## Consequences

- Accounting no longer carries the company currency as a model parameter.
- Settings that change logic are versioned and can be rolled back; workspace settings that change
  only presentation are a plain update with an audit entry.
- SVG logos are refused (script risk); PNG, JPEG and WebP up to 256 KB.
