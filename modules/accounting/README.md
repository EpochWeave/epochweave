# Accounting

Double-entry bookkeeping: chart of accounts, journals, posted entries, periods, invoices, bills,
payments, bank reconciliation, revaluation, year-end close and the financial statements.

A module package: installed per workspace through the change pipeline (Settings → Modules, or a
change set with `installModule`). Every rule is data: objects, models, flows, workflows, layouts and
reports. Spec: `docs/specs/accounting.md`.

## Layout

One folder per area of accounting, one file per object with everything about it (fields, flow,
models, workflows, layout). `module.ts` holds the manifest and lists the pieces in order.

```
src/
  module.ts           manifest and the layer, in order
  settings.ts         numbering and default terms (Settings > Modules > Accounting)
  shared/build.ts     builders: object, field, define, f (a formula), onlyWhen, clearDrafts
  data/               starter chart, journals and tax codes, as plain data
  ledger/             accounts, journals, periods, entries and lines, setup
  sales-purchases/    contacts, tax codes, invoices and bills, payments
  bank/               statements, matching, reconciliation
  close/              year-end close, revaluation of foreign balances
  reports/            statements, aging, the overview, shared datasets
tests/                scenarios run through the install path on a real database
```
