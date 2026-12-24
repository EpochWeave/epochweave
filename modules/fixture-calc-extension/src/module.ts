import { defineModule } from '@ew/sdk';

/** A data-only extension: patches fixture-calc's model element by element. */
export default defineModule({
  manifest: {
    key: 'fixture-calc-extension',
    name: 'Fixture: calculator extension',
    version: '1.0.0',
    tier: 'partner',
    description: 'Test fixture: a dated parameter and a new formula for an extension point. Not a product module.',
    publisher: 'EpochWeave',
    requires: { 'fixture-calc': '^1.0.0' },
  },
  layer: [
    {
      op: 'patch',
      id: 'model:fixturecalc.quote',
      elements: [
        {
          id: 'parameter:surchargeRate',
          kind: 'parameter',
          name: 'surchargeRate',
          type: 'number',
          versions: [
            { from: '2026-01-01', value: '0.02' },
            { from: '2027-01-01', value: '0.03' },
          ],
        },
        { id: 'value:adjustments', formula: '[{code: "SURCHARGE", amount: ROUND(subtotal * surchargeRate, 0.01, "half-up")}]' },
        {
          id: 'example:surcharge',
          kind: 'example',
          name: 'surcharge in 2026',
          asOf: '2026-06-01',
          input: { lines: [{ qty: '1', unitAmount: { amount: '100', currency: 'XTS' } }] },
          expect: { total: { amount: '102', currency: 'XTS' } },
        },
      ],
    },
  ],
});
