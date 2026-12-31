# Modules

A module is a ready set-up that can be installed in any workspace: objects, rules, workflows, reports and documents, all as data.
Nothing in the platform imports a module. How to make one: [docs/modules.md](../docs/modules.md).

## For clients

| Module                           | What it is                                                                   |
| -------------------------------- | ---------------------------------------------------------------------------- |
| [accounting](accounting)         | Double-entry bookkeeping, from invoices to year-end. The large example       |
| [equipment-hire](equipment-hire) | Quotes, bookings, returns and payments of a hire business. The small example |

## For tests only

Their names start with `fixture-`. They are **left out of the production images** and no client can see them. Each keeps one part of
the platform honest by using it the way a real module would.

| Module                                           | What fails if it breaks                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------------------ |
| [fixture-calc](fixture-calc)                     | Installing a module, and its calculations                                            |
| [fixture-calc-extension](fixture-calc-extension) | A module that changes a calculation of another one, such as a country's rules        |
| [fixture-events](fixture-events)                 | A module that announces something, which starts a workflow elsewhere                 |
| [fixture-wasm](fixture-wasm)                     | Sandboxed code of a module                                                           |
| [fixture-showcase](fixture-showcase)             | Every kind of record page and a till. Also used by the phone tests and the load test |
