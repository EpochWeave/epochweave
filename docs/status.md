# Status

As of 31 December 2026. Everything described here is on `main`. Nothing is hosted yet and there are no paying clients.

## What works

**Setting a system up, without code**

- Objects, fields, stages with rules for each move, numbering, and prices that are copied when a record is made
- Calculations: totals, sums over linked records, dates, conversion of currencies
- Checks in plain sentences, with conditions, which can also stop other records from breaking them, such as selling more than is in stock
- Hiding fields from a role; assigning records to people
- Record pages, the sidebar and start pages, changed on the screen itself, with an icon for each kind of record
- A sandbox to try changes in, and a history with a way back

**Using it**

- Lists as a table, a board or a calendar; filters joined with "and" or "or"; search across all records; changing many at once
- Import from CSV, for new records and for updates; export of everything
- Files and photos; quotes, invoices and receipts as PDF with the client's logo
- Reports with several figures, charts and lists, which can be pinned to the sidebar and kept to some roles
- Notifications and approvals; every client screen works on a phone

**Automation and connections**

- Workflows that start on a record, a time, a button or a message from outside. A run can be tried without effect, inspected, and
  tried again from where it failed
- Connections to outside services described as data, email, webhooks, and an API (REST, GraphQL and MCP)
- An assistant that answers questions and proposes changes, with the person's own permissions
- Build with AI: from a description to records, stages, checks, calculated amounts, documents, reports and workflows. It lists what was asked
  for and what does it, and everything is tested before anything is added
- An AI step in workflows that writes a text, or sorts what came in and reads values from it
- AI apps such as Claude can work in a workspace as an agent, with the tools its role allows, and build systems in it the same way

The assistant, Build with AI and AI steps need an AI key of the client. An AI app that connects brings its own model.

**Ready to install:** accounting and equipment hire, and two interfaces, a listing with bookings and a point of sale.

**Running the platform:** a staff console, nightly backups with a tested restore, and images for one server.

## Needed before the first client goes live

These need a person, not code. The full list is in [operations/go-live.md](operations/go-live.md).

1. A server and a domain.
2. Terms, a privacy notice and a data processing agreement.
3. A security review by someone outside.
4. A trial of each outside service with a real account: M-Pesa, WhatsApp, SMS and email. They have only been tested against
   stand-ins. AI has been tried with a real model from Anthropic; one from OpenAI has not.

## Known limits

- **Payments and messages** are typed in or sent by hand until those accounts are connected.
- **It needs internet.** There is no offline use and no app in the app stores.
- **AI apps connect with an agent's key.** Signing in from the app itself (OAuth) is not built, so apps that accept nothing else cannot
  connect.
- **Build with AI cannot change stages that exist.** It adds to a record; new stages and moves on it are made in the Builder.
- **A copied value can be typed over.** The price that an order line takes from the item is a starting point, not a fixed one.
- **A new field is seen by every role** until someone hides it.
- **Quantities have no units.** Money has a currency; "10 kg" is a number and a word.
- **Large tables:** searching and sorting by text or by a linked name read the whole table, and an import writes row by row.
- **Events, workflow runs and notifications are kept for good.** A million events take about 1.3 GB.
- **Stored JSON:** in about 70 places the code trusts the type of what it reads back from its own tables.
- **Rust code** is not checked for formatting yet.

## Next, when clients ask for it

- Reports: filters joined with "or", and sending them by email on a schedule
- Teams, and clearing a person's shares when they leave
- Units on quantities, and favourites
- Workflows: a form for the steps that modules add, which are written as JSON today
- Interfaces: larger lists, and modules that bring their own
- Accounting: dimensions such as branch or project
- Publishing the module kit, so that outside developers can build without this repository
