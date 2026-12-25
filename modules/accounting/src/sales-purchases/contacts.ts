import { define, type Entry, field, NS, object } from '../shared/build';

// ---------------------------------------------------------------------------------------------
// Contacts and tax codes
// ---------------------------------------------------------------------------------------------

export const contacts: Entry[] = [
  object('contact', 'Contact', 'Contacts', { titleField: 'name', icon: 'users', picture: { kind: 'company' } }),
  field('contact', 'name', 'text', 'Name', { required: true }),
  field('contact', 'isCustomer', 'boolean', 'Customer', { defaultValue: true }),
  field('contact', 'isSupplier', 'boolean', 'Supplier', { defaultValue: false }),
  field('contact', 'email', 'email', 'Email'),
  field('contact', 'phone', 'phone', 'Phone'),
  field('contact', 'termsDays', 'integer', 'Payment terms (days)', { defaultValue: 30 }),
  field('contact', 'notes', 'longText', 'Notes'),
  define(`model:${NS}.contactRules`, 'model', {
    name: 'Contact rules',
    object: `${NS}.contact`,
    purpose: 'validation',
    on: 'save',
    elements: [
      { id: 'terms', kind: 'input', name: 'termsDays', type: 'number' },
      {
        id: 'termsRange',
        kind: 'check',
        name: 'termsRange',
        formula: 'ISBLANK(termsDays) OR (termsDays >= 0 AND termsDays <= 365)',
        message: 'Payment terms are between 0 and 365 days',
      },
    ],
  }),
];
