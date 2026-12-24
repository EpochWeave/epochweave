import { createTestWorkspace } from '@ew/sdk/testing';
import { describe, expect, it } from 'vitest';
import mod from '../src/module';

describe('accounting', () => {
  it('is an official module made only of data', () => {
    expect(mod.manifest).toMatchObject({ key: 'accounting', tier: 'official' });
    expect(mod.server).toBeUndefined();
  });

  it('installs through the module host with its objects, flows, models, workflows and pages', async () => {
    const ws = await createTestWorkspace({ install: ['accounting'] });
    expect(ws.installed().map((m) => m.manifest.key)).toEqual(['accounting']);
    const ids = ws.layers.flatMap((l) => l.entries).map((e) => e.id);
    for (const id of [
      'object:accounting.account',
      'object:accounting.journal',
      'object:accounting.period',
      'object:accounting.entry',
      'object:accounting.line',
      'flow:accounting.entry',
      'model:accounting.postingRules',
      'workflow:accounting.reverse',
      'workflow:accounting.setup',
      'layout:accounting.entry',
      'settings:accounting',
    ])
      expect(ids).toContain(id);
  });

  it('passes every example its models carry', async () => {
    const ws = await createTestWorkspace({ install: ['accounting'] });
    const expected: Record<string, number> = {
      'model:accounting.accountSide': 2,
      'model:accounting.line': 5,
      'model:accounting.invoiceLine': 2,
      'model:accounting.billLine': 2,
    };
    for (const [id, count] of Object.entries(expected)) {
      const run = ws.context.models.byId(id)?.test();
      expect(run?.results.length, id).toBe(count);
      expect(run?.results.filter((r) => !r.passed) ?? [], id).toEqual([]);
      expect(run?.passed, id).toBe(true);
    }
  });
});
