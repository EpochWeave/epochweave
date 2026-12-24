import { defineModule, type LayerEntry } from '@ew/sdk';

/**
 * Accounting: Double-entry bookkeeping: chart of accounts, journals, posted entries, periods and financial statements.
 * Every rule is data: objects, fields, flows, models, workflows, layouts and navigation.
 */
const NS = 'accounting';

const layer: LayerEntry[] = [
  {
    op: 'define',
    id: `object:${NS}.item`,
    type: 'object',
    props: { key: `${NS}.item`, labelSingular: 'Item', labelPlural: 'Items', titleField: 'name' },
  },
  {
    op: 'define',
    id: `field:${NS}.item.name`,
    type: 'field',
    props: { object: `${NS}.item`, key: 'name', type: 'text', label: 'Name', required: true },
  },
];

export default defineModule({
  manifest: {
    key: 'accounting',
    name: 'Accounting',
    version: '0.1.0',
    tier: 'official',
    description: 'Double-entry bookkeeping: chart of accounts, journals, posted entries, periods and financial statements.',
    publisher: 'EpochWeave',
  },
  layer,
});
