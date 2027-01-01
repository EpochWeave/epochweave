import { define, type Entry, field, NS, object, options } from '../shared/build';

export const taxCodes: Entry[] = [
  object('taxCode', 'Tax code', 'Tax codes', { sidebar: { group: 'Ledger', position: 4 }, titleField: 'name', icon: 'receipt' }),
  field('taxCode', 'code', 'text', 'Code', { required: true, unique: true, maxLength: 20 }),
  field('taxCode', 'name', 'text', 'Name', { required: true }),
  field('taxCode', 'rate', 'decimal', 'Rate', { required: true, scale: 4, description: 'As a fraction: 0.16 is 16%' }),
  field('taxCode', 'use', 'select', 'Used on', { required: true, ...options(['sales', 'Sales'], ['purchases', 'Purchases']) }),
  field('taxCode', 'account', 'relation', 'Posts to', { target: `${NS}.account`, required: true }),
  field('taxCode', 'active', 'boolean', 'Active', { defaultValue: true }),
  define(`model:${NS}.taxCodeRules`, 'model', {
    name: 'Tax code rules',
    object: `${NS}.taxCode`,
    purpose: 'validation',
    on: 'save',
    elements: [
      { id: 'rate', kind: 'input', name: 'rate', type: 'number' },
      {
        id: 'range',
        kind: 'check',
        name: 'range',
        formula: 'ISBLANK(rate) OR (rate >= 0 AND rate < 1)',
        message: 'A rate is a fraction from 0 to under 1 (0.16 is 16%)',
      },
    ],
  }),
];
