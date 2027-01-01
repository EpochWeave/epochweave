import { type Entry, field, NS, object, options } from '../shared/build';

/** Journals: each numbers its own entries. */
export const journals: Entry[] = [
  object('journal', 'Journal', 'Journals', { sidebar: { group: 'Ledger', position: 3 }, titleField: 'name', icon: 'library' }),
  field('journal', 'code', 'text', 'Code', { required: true, unique: true, maxLength: 10 }),
  field('journal', 'name', 'text', 'Name', { required: true }),
  field(
    'journal',
    'kind',
    'select',
    'Kind',
    options(['general', 'General'], ['sales', 'Sales'], ['purchases', 'Purchases'], ['bank', 'Bank'], ['cash', 'Cash']),
  ),
  field('journal', 'defaultAccount', 'relation', 'Default account', { target: `${NS}.account` }),
  field('journal', 'description', 'longText', 'Description'),
];
