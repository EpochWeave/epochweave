import { defineModule, type LayerEntry, type TraceEntry, type ValueJson } from '@ew/sdk';

/** Service shape tests use. Product modules would publish this in a contract package. */
export interface QuoteService {
  quote(
    input: Record<string, ValueJson>,
    date: string,
    explain?: boolean,
  ): { outputs: Record<string, ValueJson>; trace: TraceEntry[] | undefined; model: string; layers: readonly string[] };
}

const quoteModel: LayerEntry = {
  op: 'define',
  id: 'model:fixturecalc.quote',
  type: 'model',
  props: {
    name: 'Quote',
    group: 'fixturecalc.quote',
    outputs: ['lines', 'subtotal', 'adjustments', 'total'],
    elements: [
      { id: 'input:lines', kind: 'input', name: 'lines', type: { list: { record: { qty: 'number', unitAmount: 'money' } } } },
      { id: 'value:lineTotal', kind: 'value', name: 'lineTotal', collection: 'lines', formula: 'ROUND(qty * unitAmount, 0.01, "half-up")' },
      { id: 'value:subtotal', kind: 'value', name: 'subtotal', formula: 'SUM(lines, l => l.lineTotal)' },
      {
        id: 'value:adjustments',
        kind: 'value',
        name: 'adjustments',
        description: 'Extension point: other layers fill this list.',
        type: { list: { record: { code: 'text', amount: 'money' } } },
        formula: '[]',
      },
      { id: 'value:total', kind: 'value', name: 'total', formula: 'subtotal + SUM(adjustments, a => a.amount)' },
      {
        id: 'check:notNegative',
        kind: 'check',
        name: 'The total is not negative',
        formula: 'AMOUNT(total) >= 0',
        message: 'the total must not be negative',
      },
      {
        id: 'example:twoLines',
        kind: 'example',
        name: 'two lines',
        asOf: '2026-06-01',
        input: {
          lines: [
            { qty: '2', unitAmount: { amount: '10.005', currency: 'XTS' } },
            { qty: '1', unitAmount: { amount: '5', currency: 'XTS' } },
          ],
        },
        expect: { subtotal: { amount: '25.01', currency: 'XTS' } },
      },
    ],
  },
};

export default defineModule<QuoteService>({
  manifest: {
    key: 'fixture-calc',
    name: 'Fixture: calculator',
    version: '1.0.0',
    tier: 'official',
    description: 'Test fixture for the module host and the logic engine. Not a product module.',
    publisher: 'EpochWeave',
  },
  layer: [quoteModel],
  server: (ctx) => ({
    quote(input, date, explain = false) {
      const model = ctx.models.versionInForce('fixturecalc.quote', date);
      if (!model) throw new Error(`No quote model is in force on ${date}`);
      const r = model.evaluate(input, { asOf: date, trace: explain });
      return { outputs: r.outputs, trace: r.trace, model: model.id, layers: model.layers };
    },
  }),
});
