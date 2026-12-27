# WP-51: Equipment hire, the first demo

A system for a business that hires out tents, chairs, sound equipment and tools, built as an ordinary
module (`modules/equipment-hire`) to prove how quickly a client system can be made, and what the
platform still lacks. The timed report is [WP-51-report](../reports/WP-51-first-demo.md).

## Research: how such a business works

What rental systems agree on, and what this module keeps:

- A **quote** promises nothing. Stock is taken when the booking is **confirmed**, usually against a
  deposit, for whole days, first and last day included.
- Equipment is counted, not tracked one by one ("120 of 200 chairs"). What is being repaired or was
  lost cannot be hired out.
- Things come back in parts, late, damaged or not at all. Each has its price: a day's hire for each
  day late, an agreed amount for damage, the replacement price for what is missing.
- Customers pay in several goes. What they owe is the hire, delivery and later charges, less a
  discount and what they have paid. A deposit is a payment like any other; what is left over is refunded.
- What an item costs per day is agreed when it is booked. A new price list must not change old bookings.

Left out: serial numbers per piece, hire by the hour, price tiers per week, delivery routes, tax.

## Records

| Record                          | What it holds                                                                                                                                         |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Customer                        | name, person or company, phone, email, town; what they owe over all bookings                                                                          |
| Item                            | name, kind, photo, price per day, replacement price, how many are owned; calculated: in repair, lost, fit for hire                                    |
| Booking                         | customer, event, place, first and last day, delivery, discount, deposit asked; calculated: days, hire, later charges, total, paid, balance, still out |
| Booked item (part of a booking) | item, how many, price per day (taken from the item when booked); calculated: per day, returned, still out, charges                                    |
| Return (part of a booked item)  | day, how many in good order, damaged, missing, damage charge, photo, note, repaired since; calculated: days late, charge                              |
| Payment (part of a booking)     | kind (deposit, payment, refund), day, amount, way, reference                                                                                          |

A booking goes `quote → confirmed → out → returned → settled`, or `cancelled` from a quote or a
confirmed booking. Confirmed bookings go back to `quote` to be changed.

| Move      | Needs                                                                            |
| --------- | -------------------------------------------------------------------------------- |
| Confirm   | at least one item; every item free on every day (the platform's capacity, below) |
| Hand out  | the deposit asked for is paid                                                    |
| Take back | nothing still out                                                                |
| Settle    | a balance of exactly nothing                                                     |

Dates and booked items are fixed from `confirmed` on; returns and payments go on.

## What the platform gains

Both are generic, known to no module, and off until a component asks for them.

1. **Capacity** ([ADR 0049](../adr/0049-capacity.md)): an object may say that its records take some of
   what a linked record has, over a period. The platform refuses a save that would take more than there
   is at any one moment, also for two saves at the same time. `capacity.free` tells what is free in a
   period; the lines of a record show it.
2. **Taken from the linked record** ([ADR 0050](../adr/0050-values-taken-from-a-link.md)): a field may
   be filled from the record a link points to when it is left empty, and keeps that value.

## Permissions

The module adds no roles: members work with all records as the workspace allows. Capacity counts
bookings the person may not read, and says only how many are free, never whose they are. `capacity.free`
needs read rights on the items it is asked about.

## Failure cases

| Case                                                          | What happens                                                                              |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Two people confirm the last tent at the same moment           | one is confirmed, the other is told how many are free and from when to when               |
| Two lines of one booking ask for the same item                | counted together                                                                          |
| Two people take back the same chairs at the same moment       | one is saved, the other is refused                                                        |
| More comes back than went out                                 | refused, with how many are still out                                                      |
| Returned before the first day, or on a booking not handed out | refused                                                                                   |
| Damage leaves fewer than later bookings need                  | the return is saved (it happened); those bookings show a shortage and no new one is taken |
| Something is still out after the last day                     | it stays taken until it comes back                                                        |
| Last day before the first                                     | refused                                                                                   |
| Refund larger than what was paid                              | refused                                                                                   |

## Limits

A capacity check reads only records that overlap the period; `capacity.free` takes 200 records per call. Items are counted in whole numbers.

## Acceptance tests

Written first, in `modules/equipment-hire/tests` unless said otherwise.

1. The story: quote, confirm, deposit, hand out, return with one damaged, charge, settle.
2. Overlapping dates are refused, days that touch count as overlapping, separate dates are not refused,
   and two short bookings in a long one count by their busiest day, not added up.
3. Twenty confirmations of the last items at the same moment: exactly as many succeed as there is stock.
4. Partial returns over several days; nothing over what went out, also from two people at once.
5. Late, damaged and missing are charged; repaired pieces can be hired again, missing ones cannot.
6. Balances after deposits, payments, refunds, discounts and removed payments; the customer's sum.
7. A price change leaves booked prices as they were.
8. Quote and receipt print with their amounts. The sample data loads, tells its story and is removed.
9. Platform (`libs/…/tests`): capacity with dates and date-times, one relation away, another workspace's
   records never counted, a rolled back save takes nothing; and what the pipeline refuses. The plan of
   the query on 100,000 lines is in the pull request.
