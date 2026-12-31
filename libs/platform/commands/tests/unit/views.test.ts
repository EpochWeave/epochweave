import { describe, expect, it } from 'vitest';
import type { Capability } from '@ew/platform/authz';
import { CommandBus, CommandRegistry, viewCommands, type CommandAccess, type CommandContext, type MetadataPipeline } from '../../src';

const T = '00000000-0000-7000-8000-000000000001';
const U = '00000000-0000-7000-8000-00000000000a';

function access(caps: readonly Capability[]): CommandAccess {
  const no = (): Promise<never> => Promise.reject(new Error('not used'));
  return {
    can: (c) => Promise.resolve(caps.includes(c)),
    assertCan: no,
    canCreate: no,
    assertCanCreate: no,
    canRecord: no,
    assertRecord: no,
    readScope: no,
    hiddenFields: no,
    share: no,
    unshare: no,
    shares: no,
    holdsRole: no,
    canRecords: (_object, records) => Promise.resolve(records.map(() => false)),
    holdsAnyRole: no,
    actsOnSome: no,
  };
}
const ctx: CommandContext = { tenantId: T, actor: { type: 'user', id: U }, access: access(['manageViews']) };

describe('workspace views from a module', () => {
  it('are saved as a patch on top of the module, with elements merged one by one', async () => {
    const applied: unknown[] = [];
    const moduleView = {
      id: 'view:crm.deal.all',
      type: 'view' as const,
      props: {
        object: 'crm.deal',
        name: 'All deals',
        kind: 'table',
        elements: [
          { id: 'name', field: 'name' },
          { id: 'amount', field: 'amount' },
        ],
      },
      ownership: {},
      definedBy: 'module:crm',
      propSources: {},
    };
    const unused = (): Promise<never> => Promise.reject(new Error('not used'));
    const pipeline: MetadataPipeline = {
      check: unused,
      preview: unused,
      history: unused,
      rollback: unused,
      resolved: () => Promise.resolve({ version: 3, modules: [], components: [moduleView], tenantEntries: [], events: [] }),
      apply: (_t, cs) => {
        applied.push(cs);
        return Promise.resolve({ version: 4, report: { ok: true, issues: [], diff: [], models: [], destructive: [] } });
      },
    };
    const bus = new CommandBus(
      new CommandRegistry().register(...viewCommands({ pipeline, personal: { list: unused, save: unused, remove: unused } })),
    );
    await bus.execute(ctx, 'views.save', {
      visibility: 'workspace',
      id: 'view:crm.deal.all',
      expectedVersion: 3,
      props: {
        object: 'crm.deal',
        name: 'All deals',
        kind: 'table',
        elements: [{ id: 'name', field: 'name', width: 240 }],
        sort: [{ field: 'name', direction: 'asc' }],
      },
    });
    expect(applied).toEqual([
      {
        title: 'Save view All deals',
        source: 'user',
        ops: [
          {
            op: 'upsertEntry',
            entry: {
              op: 'patch',
              id: 'view:crm.deal.all',
              props: { name: 'All deals', sort: [{ field: 'name', direction: 'asc' }] },
              elements: [{ id: 'name', field: 'name', width: 240 }],
              removeElements: ['amount'],
            },
          },
        ],
      },
    ]);
  });
});
