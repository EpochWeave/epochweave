import { describe, expect, it } from 'vitest';
import type { ComponentType } from '@ew/shared/contracts';
import { memberMetadata } from '../../src/domain/member-metadata';

const c = (type: ComponentType, props: Record<string, unknown> = {}) => ({ id: `${type}:x.y`, type, props });

describe('what members see of the setup', () => {
  it('is everything pages are drawn from, whole', () => {
    const pages = (['object', 'field', 'view', 'flow', 'layout', 'navigation', 'screen', 'report', 'document'] as const).map((t) =>
      c(t, { a: 1 }),
    );
    expect(memberMetadata(pages)).toEqual(pages);
  });

  it('is which fields are calculated, without how', () => {
    const elements = [
      { kind: 'input', name: 'cost' },
      { kind: 'value', name: 'margin', formula: 'price - cost' },
    ];
    const model = { name: 'Margin', object: 'x.y', purpose: 'calculation', on: 'save', elements };
    const shown = { object: 'x.y', purpose: 'calculation', on: 'save', elements: [] };
    expect(memberMetadata([c('model', model)])).toEqual([c('model', { ...shown, outputs: ['margin'] })]);
    expect(memberMetadata([c('model', { ...model, outputs: ['total'] })])).toEqual([c('model', { ...shown, outputs: ['total'] })]);
    expect(memberMetadata([c('model', { ...model, on: undefined })])).toEqual([]);
  });

  it('is which workflows can be started by hand, without what they do', () => {
    const steps = [{ type: 'sendEmail', connection: 'mail', to: 'boss@x.test' }];
    const trigger = { type: 'manual', object: 'x.y' };
    expect(memberMetadata([c('workflow', { name: 'Send', trigger, steps })])).toEqual([
      c('workflow', { name: 'Send', trigger, steps: [] }),
    ]);
    expect(memberMetadata([c('workflow', { name: 'Nightly', trigger: { type: 'schedule' }, steps }), c('sample'), c('settings')])).toEqual(
      [],
    );
  });
});
