import { describe, expect, it } from 'vitest';
import type { LayerEntry } from '@ew/shared/contracts';
import { removeEntry, upsertEntry } from '../../src/domain/tenant-layer';

const patch = (elements: Record<string, unknown>[], removeElements?: string[]): LayerEntry => ({
  op: 'patch',
  id: 'model:a.b',
  elements: elements.map((e) => ({ ...e })),
  ...(removeElements ? { removeElements } : {}),
});

describe('tenant layer upserts', () => {
  it('merges successive patches of one component element by element', () => {
    let entries = upsertEntry([], patch([{ id: 'value:x', formula: '1' }]));
    entries = upsertEntry(entries, patch([{ id: 'value:y', formula: '2' }]));
    entries = upsertEntry(entries, patch([{ id: 'value:x', label: 'X' }]));
    expect(entries).toEqual([
      {
        op: 'patch',
        id: 'model:a.b',
        elements: [
          { id: 'value:x', formula: '1', label: 'X' },
          { id: 'value:y', formula: '2' },
        ],
      },
    ]);
  });

  it('a removal drops the element and a later edit brings it back', () => {
    let entries = upsertEntry([], patch([{ id: 'value:x', formula: '1' }]));
    entries = upsertEntry(entries, patch([], ['value:x']));
    expect(entries[0]).toEqual({ op: 'patch', id: 'model:a.b', removeElements: ['value:x'] });
    entries = upsertEntry(entries, patch([{ id: 'value:x', formula: '3' }]));
    expect(entries[0]).toEqual({ op: 'patch', id: 'model:a.b', elements: [{ id: 'value:x', formula: '3' }] });
  });

  it('a patch of a tenant definition folds into the definition', () => {
    const def: LayerEntry = {
      op: 'define',
      id: 'model:a.b',
      type: 'model',
      props: { name: 'B', elements: [{ id: 'value:x', kind: 'value', name: 'x', formula: '1' }] },
    };
    const entries = upsertEntry([def], patch([{ id: 'value:x', formula: '2' }]));
    expect(entries[0]).toEqual({ ...def, props: { name: 'B', elements: [{ id: 'value:x', kind: 'value', name: 'x', formula: '2' }] } });
  });

  it('removeEntry reverts a customization', () => {
    expect(removeEntry([patch([{ id: 'value:x' }])], 'model:a.b')).toEqual([]);
  });
});
