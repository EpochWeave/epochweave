/**
 * End to end through the real install path: modules come from the development registry, layers
 * resolve platform -> modules -> tenant, and the logic engine evaluates the effective model.
 * Nothing here imports a module's code.
 */
import { describe, expect, it } from 'vitest';
import { createTestWorkspace } from '@ew/sdk/testing';
import { EngineError, type LayerEntry, type TraceEntry, type ValueJson } from '@ew/sdk';

interface QuoteService {
  quote(
    input: Record<string, ValueJson>,
    date: string,
    explain?: boolean,
  ): { outputs: Record<string, ValueJson>; trace: TraceEntry[] | undefined; model: string; layers: readonly string[] };
}

const xts = (amount: string): ValueJson => ({ amount, currency: 'XTS' });
const order = { lines: [{ qty: '3', unitAmount: xts('33.33') }] };

async function quoteService(tenantEntries: LayerEntry[] = [], install = ['fixture-calc-extension']): Promise<QuoteService> {
  const ws = await createTestWorkspace({ install, tenantEntries });
  return ws.service<QuoteService>('fixture-calc');
}

describe('a module ships a model; an extension patches it', () => {
  it('the base module alone leaves the extension point empty', async () => {
    const svc = await quoteService([], ['fixture-calc']);
    const r = svc.quote(order, '2026-06-01');
    expect(r.outputs['total']).toEqual(xts('99.99'));
    expect(r.outputs['adjustments']).toEqual([]);
    expect(r.layers).toEqual(['module:fixture-calc']);
  });

  it('the extension fills it, with the parameter version in force on the date', async () => {
    const svc = await quoteService();
    expect(svc.quote(order, '2026-06-01').outputs['total']).toEqual(xts('101.99'));
    expect(svc.quote(order, '2027-02-01').outputs['total']).toEqual(xts('102.99'));
    expect(svc.quote(order, '2026-06-01').layers).toEqual(['module:fixture-calc', 'module:fixture-calc-extension']);
  });

  it('every example of the effective model passes', async () => {
    const ws = await createTestWorkspace({ install: ['fixture-calc-extension'] });
    const model = ws.context.models.byId('model:fixturecalc.quote');
    const run = model?.test();
    expect(run?.results.map((r) => [r.name, r.passed])).toEqual([
      ['two lines', true],
      ['surcharge in 2026', true],
    ]);
  });

  it('explains how the total was calculated', async () => {
    const r = (await quoteService()).quote(order, '2026-06-01', true);
    expect(r.trace?.map((t) => t.element)).toEqual(['lineTotal', 'subtotal', 'adjustments', 'total']);
  });
});

describe('a tenant customizes the model without code', () => {
  it('adds an input and an exception, and its own parameter version', async () => {
    const tenant: LayerEntry = {
      op: 'patch',
      id: 'model:fixturecalc.quote',
      elements: [
        { id: 'input:loyal', kind: 'input', name: 'loyal', type: 'bool' },
        {
          id: 'value:adjustments',
          exceptions: [{ when: 'COALESCE(loyal, FALSE)', then: '[]', label: 'loyal customers pay no surcharge' }],
        },
        { id: 'parameter:surchargeRate', versions: [{ from: '2026-01-01', value: '0.05' }] },
      ],
    };
    const svc = await quoteService([tenant]);
    expect(svc.quote(order, '2026-06-01').outputs['total']).toEqual(xts('104.99'));
    expect(svc.quote({ ...order, loyal: true }, '2026-06-01').outputs['total']).toEqual(xts('99.99'));
    expect(svc.quote(order, '2026-06-01').layers).toEqual(['module:fixture-calc', 'module:fixture-calc-extension', 'tenant']);
  });

  it('can remove an element a module added', async () => {
    const tenant: LayerEntry = { op: 'patch', id: 'model:fixturecalc.quote', removeElements: ['example:surcharge'] };
    const ws = await createTestWorkspace({ install: ['fixture-calc-extension'], tenantEntries: [tenant] });
    expect(
      ws.context.models
        .byId('model:fixturecalc.quote')
        ?.test()
        .results.map((r) => r.name),
    ).toEqual(['two lines']);
  });

  it('a change that breaks the model is reported with the element that broke it', async () => {
    const tenant: LayerEntry = {
      op: 'patch',
      id: 'model:fixturecalc.quote',
      elements: [{ id: 'value:adjustments', formula: 'subtotal * 2' }],
    };
    const svc = await quoteService([tenant]);
    try {
      svc.quote(order, '2026-06-01');
      expect.fail('expected the engine to refuse the model');
    } catch (e) {
      expect(e).toBeInstanceOf(EngineError);
      expect((e as EngineError).code).toBe('INVALID_MODEL');
      expect((e as EngineError).diagnostics[0]?.element).toBe('adjustments');
    }
  });

  it('checks in the model protect every calculation', async () => {
    const tenant: LayerEntry = {
      op: 'patch',
      id: 'model:fixturecalc.quote',
      elements: [{ id: 'value:adjustments', formula: '[{code: "CREDIT", amount: subtotal * -2}]' }],
    };
    await expect(quoteService([tenant]).then((s) => s.quote(order, '2026-06-01'))).rejects.toThrow(/must not be negative/);
  });
});
