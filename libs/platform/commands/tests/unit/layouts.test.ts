import { describe, expect, it } from 'vitest';
import type { Capability } from '@ew/platform/authz';
import { CommandBus, CommandRegistry, layoutCommands, type CommandAccess, type CommandContext, type MetadataPipeline } from '../../src';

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
const ctx = (caps: readonly Capability[]): CommandContext => ({ tenantId: T, actor: { type: 'user', id: U }, access: access(caps) });

const moduleLayout = {
  id: 'layout:shop.document',
  type: 'layout' as const,
  props: {
    name: 'Document',
    template: 'document',
    elements: [
      { id: 'main', kind: 'section', label: 'Details' },
      { id: 'customer', kind: 'field', parent: 'main', field: 'customer' },
      { id: 'due', kind: 'field', parent: 'main', field: 'due' },
    ],
  },
  ownership: {},
  definedBy: 'module:shop',
  propSources: {},
};
const moduleObject = {
  id: 'object:shop.invoice',
  type: 'object' as const,
  props: { key: 'shop.invoice', labelSingular: 'Invoice', labelPlural: 'Invoices' },
  ownership: {},
  definedBy: 'module:shop',
  propSources: {},
};

function setup(components: unknown[]) {
  const applied: unknown[] = [];
  const unused = (): Promise<never> => Promise.reject(new Error('not used'));
  const pipeline: MetadataPipeline = {
    check: unused,
    preview: unused,
    history: unused,
    rollback: unused,
    resolved: () => Promise.resolve({ version: 7, modules: [], components: components as never, tenantEntries: [], events: [] }),
    apply: (_t, cs) => {
      applied.push(cs);
      return Promise.resolve({ version: 8, report: { ok: true, issues: [], diff: [], models: [], destructive: [] } });
    },
  };
  return {
    applied,
    bus: new CommandBus(
      new CommandRegistry().register(
        ...layoutCommands({
          pipeline,
          interfaces: { published: () => Promise.resolve([]), load: () => Promise.reject(new Error('none')) },
        }),
      ),
    ),
  };
}

describe('layouts.save', () => {
  it("keeps a workspace change to a module's layout as a patch, element by element", async () => {
    const { applied, bus } = setup([moduleLayout]);
    await bus.execute(ctx(['manageViews']), 'layouts.save', {
      id: 'layout:shop.document',
      expectedVersion: 7,
      props: {
        name: 'Document',
        template: 'document',
        elements: [
          { id: 'main', kind: 'section', label: 'Invoice' },
          { id: 'customer', kind: 'field', parent: 'main', field: 'customer', position: 2 },
        ],
      },
    });
    expect(applied).toEqual([
      {
        title: 'Save a record layout: Document',
        source: 'user',
        ops: [
          {
            op: 'upsertEntry',
            entry: {
              op: 'patch',
              id: 'layout:shop.document',
              props: { name: 'Document', template: 'document' },
              elements: [
                { id: 'main', kind: 'section', label: 'Invoice' },
                { id: 'customer', kind: 'field', parent: 'main', field: 'customer', position: 2 },
              ],
              removeElements: ['due'],
            },
          },
        ],
      },
    ]);
  });

  it('defines a new layout when the workspace has none', async () => {
    const { applied, bus } = setup([]);
    const props = { name: 'Lease page', template: 'standard', elements: [{ id: 's', kind: 'section' }] };
    await bus.execute(ctx(['manageViews']), 'layouts.save', { id: 'layout:custom.lease', expectedVersion: 7, props });
    expect(applied).toEqual([
      {
        title: 'Save a record layout: Lease page',
        source: 'user',
        ops: [{ op: 'upsertEntry', entry: { op: 'define', id: 'layout:custom.lease', type: 'layout', props } }],
      },
    ]);
  });

  it('is refused without manageViews', async () => {
    const { applied, bus } = setup([]);
    await expect(
      bus.execute(ctx([]), 'layouts.save', {
        id: 'layout:custom.lease',
        expectedVersion: 7,
        props: { name: 'x', template: 'standard', elements: [] },
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(applied).toEqual([]);
  });

  it('will not overwrite a component of another type', async () => {
    const { bus } = setup([{ ...moduleObject, id: 'layout:shop.invoice' }]);
    await expect(
      bus.execute(ctx(['manageViews']), 'layouts.save', { id: 'layout:shop.invoice', expectedVersion: 7, props: {} }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('navigation.save and screens.save', () => {
  it('accept only the workspace navigation id', async () => {
    const { bus } = setup([]);
    await expect(
      bus.execute(ctx(['manageViews']), 'navigation.save', { id: 'navigation:mine', expectedVersion: 7, props: { elements: [] } }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const { applied, bus: ok } = setup([]);
    await ok.execute(ctx(['manageViews']), 'navigation.save', { id: 'navigation:workspace', expectedVersion: 7, props: { elements: [] } });
    expect(applied).toHaveLength(1);
  });

  it('save a screen as a tenant component', async () => {
    const { applied, bus } = setup([]);
    const props = { name: 'Till', elements: [{ id: 'tiles', kind: 'tiles', object: 'shop.product' }] };
    await bus.execute(ctx(['manageViews']), 'screens.save', { id: 'screen:custom.till', expectedVersion: 7, props });
    expect(applied).toEqual([
      {
        title: 'Save a screen: Till',
        source: 'user',
        ops: [{ op: 'upsertEntry', entry: { op: 'define', id: 'screen:custom.till', type: 'screen', props } }],
      },
    ]);
  });
});

describe('layouts.use', () => {
  it("patches a module object's layout", async () => {
    const { applied, bus } = setup([moduleObject]);
    await bus.execute(ctx(['manageViews']), 'layouts.use', { object: 'shop.invoice', layout: 'layout:shop.document', expectedVersion: 7 });
    expect(applied).toEqual([
      {
        title: 'Layout of shop.invoice',
        source: 'user',
        ops: [{ op: 'upsertEntry', entry: { op: 'patch', id: 'object:shop.invoice', props: { layout: 'layout:shop.document' } } }],
      },
    ]);
  });

  it("refuses to clear a module object's layout", async () => {
    const { bus } = setup([moduleObject]);
    await expect(
      bus.execute(ctx(['manageViews']), 'layouts.use', { object: 'shop.invoice', layout: null, expectedVersion: 7 }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('clears the layout of a workspace object', async () => {
    const { applied, bus } = setup([{ ...moduleObject, definedBy: 'tenant', props: { ...moduleObject.props, layout: 'layout:x.y' } }]);
    await bus.execute(ctx(['manageViews']), 'layouts.use', { object: 'shop.invoice', layout: null, expectedVersion: 7 });
    expect(applied).toEqual([
      {
        title: 'Layout of shop.invoice',
        source: 'user',
        ops: [
          {
            op: 'upsertEntry',
            entry: {
              op: 'define',
              id: 'object:shop.invoice',
              type: 'object',
              props: { key: 'shop.invoice', labelSingular: 'Invoice', labelPlural: 'Invoices' },
            },
          },
        ],
      },
    ]);
  });
});
