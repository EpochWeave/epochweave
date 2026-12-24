# 0026. Currencies: a base currency, daily rates and opt-in conversion

Date: 2026-12-24. Status: accepted (design agreed with the owner on 2026-12-24). Money: needs human
approval before merge.

## Context

Money values carry their currency, but nothing converted them: reports refused to add up mixed
currencies, and Accounting converted with a rate typed on every line. A KES workspace issuing a USD
invoice needs the rate of the day, a way to change it, and reports in KES.

## Decision

- The workspace has a base currency (ADR 0025). It can change only while no converted amount exists.
- Rates live in two tables: published rates fetched daily for every workspace (`ew.exchange_rates`,
  not tenant data) and rates a workspace types (`ew.tenant_rates`, row-level security). The rate on
  a day is the newest on or before it; the workspace's wins a tie; an inverse pair is used when the
  direct one is missing. One SQL function answers it, so saves and reports never look rates up per
  record from the application.
- The default provider is Frankfurter (free, no key, open source, self-hostable, central-bank
  reference rates including the Central Bank of Kenya). The operator can point elsewhere or turn
  fetching off; a failed fetch never blocks a save.
- Conversion is opt-in per money field (`convert`). The platform adds two companion fields,
  `<key>Rate` (editable) and `<key>Base` (calculated), and keeps them current while the record is
  open; a locked record keeps its rate.
- Reports always show the base currency: converted fields add up their base amounts, other money is
  converted inside the query at the rate of the record's day.

## Consequences

- Accounting can issue foreign invoices and post realised exchange differences; revaluation of open
  balances remains phase D2.
- Rates depend on an outside service; with fetching off, a workspace types its rates.
- Rounding: base amounts round half-up to the base currency's minor unit.
