# The first demo, timed

Equipment hire, from an empty folder to a rehearsed demo. 27 December 2026. Spec:
[WP-51](../specs/WP-51-equipment-hire.md). Demo script: [demo-equipment-hire](../demo-equipment-hire.md).

## In short

- **The goal is met with room to spare**: about an hour and a half of work, against a goal of three days.
- **Read that number with care.** An AI agent did the work, on a platform it had just been extending. It is
  clock time, waiting for tests included. It is not what the same work takes you by hand, and it leaves out
  talking to a client, which will be most of a real three days.
- **The module needed no code of its own.** The platform needed two new blocks, both generic, and ten
  repairs. Most of the repairs were found only by using the result the way a client would.

## Time per part

Noted during the work.

| Part                                                                                               | From  | To    | Minutes |
| -------------------------------------------------------------------------------------------------- | ----- | ----- | ------: |
| Reading, design, spec, the two platform blocks and their tests                                     | 21:41 | 21:50 |       9 |
| The module: customers, equipment, bookings, returns, payments, papers, first screen                | 21:50 | 21:53 |       3 |
| Its tests, and proof that they catch double booking                                                | 21:53 | 21:56 |       3 |
| "How many are free" on the booking                                                                 | 21:56 | 21:59 |       3 |
| Sample week with ten pictures, and its tests                                                       | 21:59 | 22:02 |       3 |
| Looking at every screen, computer and phone, and repairing what was wrong                          | 22:02 | 22:16 |      14 |
| Guides and the query on 120,000 lines                                                              | 22:16 | 22:17 |       1 |
| All checks, the demo script and following it step by step, more repairs, load and production tests | 22:17 | 23:01 |      44 |
| **Together**                                                                                       | 21:41 | 23:01 |  **80** |

This report, the pull request and the repair of the freeze below (about 25 minutes more) came after. The last row includes a restart of the work session.

What it says about the next client: **describing the business was the short part**. Seeing the result with
a client's eyes, and proving it, took three quarters of the time.

## What needed code

Nothing in the module: it is about 1,300 lines of description (records, rules, stages, pages, papers,
sample data). In the platform:

| New block                                                                                             | Why description was not enough                                                                                                 |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Capacity: never more taken than there is ([ADR 0049](../adr/0049-capacity.md))                        | Rules look before the save, so two people at once were both right. Without the lock, up to 12 bookings got through for 7 tents |
| A value taken from the linked record, then kept ([ADR 0050](../adr/0050-values-taken-from-a-link.md)) | A calculated price follows the price list for good and rewrites old bookings                                                   |

| Repair or small addition                                                                                                                      | Who else would have met it                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| **Twenty saves at the same moment could freeze each other for ten seconds and fail**: each held a database connection and waited for a second | Any busy system with totals in a base currency, accounting included |
| On an owner's phone, the setup checklist left the list no room, so no record could be opened                                                  | Every new workspace                                                 |
| A page did not show what a workflow had changed until it was reloaded                                                                         | Everyone with a workflow button                                     |
| A workflow button pushed the page wider than a phone                                                                                          | The same                                                            |
| "Cancelled" was ticked on bookings that were never cancelled                                                                                  | Every system with a way to cancel                                   |
| A line could not be opened from its record                                                                                                    | Lines with parts of their own                                       |
| A date field can start as today                                                                                                               | Every payment and visit                                             |
| Figures on a report named twice, one to a row on a phone                                                                                      | Every first screen                                                  |
| Blank amounts were printed on documents                                                                                                       | Every quote                                                         |
| Module tests can load files and sample data                                                                                                   | Every module with pictures                                          |

The documented command to create a module did not work here (`nx g @ew/tools:module` cannot be
found). `pnpm new-module` does, and the guides now say so.

## What the platform still lacks

Ranked by the time I expect each to save on the next client. The order is a judgement from one build, not
a measurement.

1. **Narrowing a picker, and coming back.** A return cannot offer only the items of its booking, so you
   open the item first; and after adding a payment you land in the list of payments, not on the booking.
2. **One form for several lines.** Taking back six items with different damage is six forms.
3. **Today's date in a formula.** Lateness is charged on return; "late so far" cannot be shown on a booking.
4. **The new blocks in the Builder.** Capacity and filled fields are written in a module, not clicked.
5. **A module cannot bring its start page and sidebar order.** You arrange them for each client.
6. **Sending.** WhatsApp and M-Pesa are by hand. Clients will ask about these first.
7. **Fields in the company's own currency.** This module is fixed to shillings.
8. **Naming a record after what it links to.** Without a hidden copied name, people saw an identifier.
9. **A calendar.** A view can be declared a calendar, but the web app draws it as a table and says nothing.
   A hire business will ask for a month at a glance.
10. **Search across all records**, and colours: five are known, others silently turn grey.

Of these, 1 and 2 are the ones a client would notice in the first week.

## Not tested

- A real iPhone or Android phone; the phone tests use a phone-size Chrome.
- CI on GitHub, which is blocked by the account's billing. The same checks passed locally.
- A real hire business. The rules come from how such systems usually work, not from one of your clients.
