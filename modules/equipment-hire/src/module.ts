import { defineModule } from '@ew/sdk';
import { booking } from './bookings/booking';
import { documents } from './bookings/documents';
import { line } from './bookings/line';
import { returns } from './bookings/return';
import { customer } from './customers/customer';
import { item } from './equipment/item';
import { payment } from './money/payment';
import { sample } from './data/sample';
import { today } from './reports/today';

/**
 * Equipment hire (spec: docs/specs/WP-51-equipment-hire.md).
 *
 * - A quote promises nothing. A confirmed booking takes its items from the first day to the last, and
 *   the platform's capacity (ADR 0049) refuses one that would take more than there is on any day.
 * - What was handed out comes back in parts, late, damaged or not at all, each at its price.
 * - Hire, delivery, later charges, discount and payments make one balance per booking and per customer.
 *
 * Every rule is data: objects, fields, flows, models, workflows and layouts.
 */
export default defineModule({
  manifest: {
    key: 'equipment-hire',
    name: 'Equipment hire',
    version: '0.1.0',
    tier: 'official',
    description:
      'Tents, chairs, sound equipment and tools for hire: bookings that never promise the same thing twice, hand-over and return in parts, charges for what is late, damaged or missing, deposits, payments and balances.',
    summary: 'Bookings, returns and deposits',
    categories: ['operations'],
    icon: 'stock',
    accent: '#877445',
    publisher: 'EpochWeave',
  },
  // Each area with everything about it, then what reads across them.
  layer: [...customer, ...item, ...booking, ...line, ...returns, ...payment, ...documents, today, sample],
});
