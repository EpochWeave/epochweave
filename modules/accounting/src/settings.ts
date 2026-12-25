import { define, type Entry } from './shared/build';

/**
 * Settings a workspace changes in Settings > Modules > Accounting (ADR 0025). Numbers take their
 * pattern from here; documents without terms take the default terms.
 */
export const settings: Entry = define('settings:accounting', 'settings', {
  label: 'Accounting',
  description: 'Numbering and default terms.',
  elements: [
    {
      id: 'invoiceNumbering',
      label: 'Invoice numbers',
      group: 'Numbering',
      type: 'pattern',
      default: 'INV-{YYYY}-{####}',
    },
    { id: 'billNumbering', label: 'Bill numbers', group: 'Numbering', type: 'pattern', default: 'BILL-{YYYY}-{####}' },
    { id: 'paymentNumbering', label: 'Payment numbers', group: 'Numbering', type: 'pattern', default: 'PAY-{YYYY}-{####}' },
    {
      id: 'entryNumbering',
      label: 'Journal entry numbers',
      group: 'Numbering',
      type: 'pattern',
      default: '{journalCode}-{YYYY}-{####}',
    },
    {
      id: 'defaultTerms',
      label: 'Default payment terms (days)',
      group: 'Defaults',
      type: 'number',
      default: '30',
    },
  ],
});
