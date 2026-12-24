import { defineModule } from '@ew/sdk';

/**
 * Test fixture: a partner module that publishes a typed event. Its own workflow publishes
 * "fixture-events.orderPlaced@1" when one of its orders is created; workspaces start their
 * workflows from that event. Not a product module.
 */
export default defineModule({
  manifest: {
    key: 'fixture-events',
    name: 'Fixture: module events',
    version: '1.0.0',
    tier: 'partner',
    description: 'Test fixture for module event contracts.',
    publisher: 'EpochWeave tests',
    events: {
      publishes: [
        {
          name: 'orderPlaced',
          version: 1,
          description: 'An order was placed.',
          payload: { reference: 'text', total: 'money', placedOn: 'date' },
        },
      ],
      subscribes: [],
    },
  },
  layer: [
    {
      op: 'define',
      id: 'object:fixtureevents.order',
      type: 'object',
      props: { key: 'fixtureevents.order', labelSingular: 'Order', labelPlural: 'Orders' },
    },
    {
      op: 'define',
      id: 'field:fixtureevents.order.reference',
      type: 'field',
      props: { object: 'fixtureevents.order', key: 'reference', type: 'text', label: 'Reference', required: true },
    },
    {
      op: 'define',
      id: 'field:fixtureevents.order.total',
      type: 'field',
      props: { object: 'fixtureevents.order', key: 'total', type: 'money', label: 'Total' },
    },
    {
      op: 'define',
      id: 'workflow:fixtureevents.announce',
      type: 'workflow',
      props: {
        name: 'Announce new orders',
        trigger: { type: 'recordEvent', object: 'fixtureevents.order', event: 'created' },
        steps: [
          {
            id: 'announce',
            type: 'publishEvent',
            event: 'fixture-events.orderPlaced@1',
            payload: {
              reference: { $formula: 'record.reference' },
              total: { $formula: 'record.total' },
              placedOn: { $formula: 'today' },
            },
          },
        ],
      },
    },
  ],
});
