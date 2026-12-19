import { describe, expect, it } from 'vitest';
import { createNativeExpressionBackend } from '@ew/runtime/rules';
import type { ModuleContext } from '../../src/application/context';
import type { KernelPort } from '../../src/application/context';
import type { ModulePackage } from '../../src/application/module-source';
import { installWorkspace } from '../../src/application/workspace';
import { ModuleValidationError, validateModule } from '../../src/domain/validate-module';
import { MemoryModuleSource } from '../../src/infrastructure/directory-source';

const kernel: KernelPort = {
  call: () => {
    throw new Error('not used');
  },
};
const expressions = createNativeExpressionBackend();

const manifest = (key: string, tier = 'official', requires: Record<string, string> = {}): Record<string, unknown> => ({
  key,
  name: key,
  version: '1.0.0',
  tier,
  description: '',
  publisher: 'test',
  requires,
});

const notes: ModulePackage = {
  manifest: manifest('notes'),
  layer: [
    { op: 'define', id: 'object:notes.note', type: 'object', props: { key: 'notes.note', labelSingular: 'Note', labelPlural: 'Notes' } },
  ],
  server: (ctx: ModuleContext) => ({ tenant: () => ctx.tenantId }),
};
const notesExtra: ModulePackage = {
  manifest: manifest('notes-extra', 'partner', { notes: '^1.0.0' }),
  layer: [{ op: 'patch', id: 'object:notes.note', props: { labelPlural: 'Memos' } }],
};

describe('installWorkspace', () => {
  it('stacks layers platform -> modules in dependency order -> tenant, and starts services', async () => {
    const ws = await installWorkspace({
      tenantId: 't1',
      source: new MemoryModuleSource([notesExtra, notes]),
      modules: ['notes-extra'],
      tenantEntries: [{ op: 'patch', id: 'object:notes.note', props: { labelSingular: 'Memo' } }],
      kernel,
      expressions,
    });
    expect(ws.layers.map((l) => l.id)).toEqual(['platform', 'module:notes', 'module:notes-extra', 'tenant']);
    expect(ws.service<{ tenant(): string }>('notes').tenant()).toBe('t1');
    expect(() => ws.service('notes-extra')).toThrow(/no server services/);
  });

  it('re-validates packages at install: a partner package with server code is refused', async () => {
    const sneaky: ModulePackage = { ...notesExtra, server: () => ({}) };
    await expect(
      installWorkspace({ tenantId: 't', source: new MemoryModuleSource([notes, sneaky]), modules: ['notes-extra'], kernel, expressions }),
    ).rejects.toThrow(ModuleValidationError);
  });
});

describe('validateModule', () => {
  it('keeps modules inside their namespace', () => {
    const layer = [
      { op: 'define', id: 'object:other.thing', type: 'object', props: { key: 'other.thing', labelSingular: 'T', labelPlural: 'Ts' } },
    ];
    expect(() => validateModule({ manifest: manifest('notes'), layer, hasServer: false })).toThrow(/outside the module namespace/);
    const field = [
      {
        op: 'define',
        id: 'field:core.person.pin',
        type: 'field',
        props: { object: 'core.person', key: 'pin', type: 'text', label: 'PIN' },
      },
    ];
    expect(() => validateModule({ manifest: manifest('notes'), layer: field, hasServer: false })).toThrow(/key starting with "notes"/);
    const rule = [
      {
        op: 'define',
        id: 'rule:other.x',
        type: 'rule',
        props: { object: 'notes.note', name: 'x', kind: 'validation', on: 'save', decision: {} },
      },
    ];
    expect(() => validateModule({ manifest: manifest('notes'), layer: rule, hasServer: false })).toThrow(/rule:notes\./);
  });

  it('refuses invalid props and duplicate entries', () => {
    const bad = [{ op: 'define', id: 'object:notes.note', type: 'object', props: { key: 'notes.note' } }];
    expect(() => validateModule({ manifest: manifest('notes'), layer: bad, hasServer: false })).toThrow(/is invalid/);
    const dup = [...notes.layer, ...notes.layer];
    expect(() => validateModule({ manifest: manifest('notes'), layer: dup, hasServer: false })).toThrow(/twice/);
  });
});
