import { describe, expect, it } from 'vitest';
import { createTestWorkspace } from '@ew/sdk/testing';
import mod from '../src/module';

describe('fixture-showcase', () => {
  it('is a partner module made of data only', () => {
    expect(mod.manifest.tier).toBe('partner');
    expect(mod.server).toBeUndefined();
  });

  it('installs through the real install path (validated again at install)', async () => {
    const ws = await createTestWorkspace({ install: ['fixture-showcase'] });
    expect(ws.installed().map((m) => m.manifest.key)).toEqual(['fixture-showcase']);
    const ids = ws.layers.flatMap((l) => l.entries.map((e) => e.id));
    expect(ids.filter((id) => id.startsWith('layout:'))).toEqual([
      'layout:fixtureshowcase.lease',
      'layout:fixtureshowcase.document',
      'layout:fixtureshowcase.ticket',
    ]);
    expect(ids.filter((id) => id.startsWith('screen:'))).toEqual(['screen:fixtureshowcase.till']);
  });

  it('calculates a line amount by the model it ships', async () => {
    const ws = await createTestWorkspace({ install: ['fixture-showcase'] });
    const model = ws.context.models.byId('model:fixtureshowcase.invoiceLineAmount');
    expect(model?.test().passed).toBe(true);
    const r = model?.evaluate({ qty: '2', price: { amount: '0.10', currency: 'KES' } }, { asOf: '2026-12-24' });
    expect(r?.outputs['amount']).toEqual({ amount: '0.2', currency: 'KES' });
  });
});
