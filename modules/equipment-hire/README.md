# Equipment hire

For a business that hires out tents, chairs, sound equipment and tools: quotes and bookings that never
promise the same thing twice, hand-over and return in parts, charges for what is late, damaged or
missing, deposits, payments, balances, printed quotes and receipts, and a first screen for the day.

Every rule is data. How such a business works and what the module keeps of it:
[docs/specs/equipment-hire.md](../../docs/specs/equipment-hire.md). How to show it to a client:
[docs/demo-equipment-hire.md](../../docs/demo-equipment-hire.md).

```
src/
  customers/customer.ts     who hires, and what they owe over all bookings
  equipment/item.ts         what is hired out: prices, how many are owned, in repair, lost and fit
  bookings/booking.ts       a booking: days, money, stages and what each move needs
  bookings/line.ts          a booked item; it takes from the stock (capacity, ADR 0049)
  bookings/return.ts        what came back, late, damaged or missing, and what that costs
  bookings/documents.ts     quote, hand-over sheet, account
  money/payment.ts          deposits, payments, refunds and their receipt
  reports/today.ts          out, due back, late, owed
  data/sample.ts            a made-up week at the yard, with the pictures in samples/
  shared/build.ts           builders and the currency, which is shillings throughout
tests/
  story.test.ts             one booking from quote to settled
  stock.test.ts             overlaps, people at the same moment, damage and lateness
  money.test.ts             returns in parts, charges, balances, prices
  demo.test.ts              the sample week, the first screen and the papers
```

The pictures in `samples/` were drawn for this module.

Run the tests with `pnpm nx test module-equipment-hire` (they need the local stack). The same story on a
phone is `apps/web/e2e/hire.spec.ts`.
