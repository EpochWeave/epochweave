import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { Layer, LayerEntry } from '@ew/shared/contracts';
import { resolveLayers, mergeUpgrade, conflictKey } from '../../src/index';

const VIEW = 'view:crm.deal.all';

function platformLayer(): Layer {
  return {
    id: 'platform',
    kind: 'platform',
    entries: [
      {
        op: 'define',
        id: 'object:crm.deal',
        type: 'object',
        props: { key: 'crm.deal', labelSingular: 'Deal', labelPlural: 'Deals', description: 'base' },
        ownership: { description: 'locked', labelPlural: 'tenantOwned' },
      },
      {
        op: 'define',
        id: VIEW,
        type: 'view',
        props: {
          object: 'crm.deal',
          name: 'All deals',
          kind: 'table',
          elements: [
            { id: 'e-name', field: 'name' },
            { id: 'e-amount', field: 'amount' },
          ],
        },
      },
    ],
  };
}

const label = fc.string({ minLength: 1, maxLength: 12 });
const layerIds = fc.uniqueArray(fc.stringMatching(/^[a-z]{3,8}$/), { minLength: 1, maxLength: 6 });

describe('layer resolution (WP-05 acceptance)', () => {
  it('top layer wins for customizable properties', async () => {
    await fc.assert(
      fc.property(layerIds, fc.array(label, { minLength: 6, maxLength: 6 }), (ids, labels) => {
        const patches: Layer[] = ids.map((id, i) => ({
          id,
          kind: 'module',
          entries: [{ op: 'patch', id: 'object:crm.deal', props: { labelSingular: labels[i] } }],
        }));
        const r = resolveLayers([platformLayer(), ...patches]);
        const deal = r.components.get('object:crm.deal');
        expect(deal?.props['labelSingular']).toBe(labels[ids.length - 1]);
        expect(deal?.propSources['labelSingular']).toBe(ids[ids.length - 1]);
      }),
    );
  });

  it('views merge by element id across layers', async () => {
    const elementPatch = fc.record({
      id: fc.constantFrom('e-name', 'e-amount', 'e-stage', 'e-owner'),
      width: fc.integer({ min: 40, max: 400 }),
    });
    await fc.assert(
      fc.property(fc.array(fc.array(elementPatch, { maxLength: 4 }), { minLength: 1, maxLength: 4 }), (layersOfPatches) => {
        const layers: Layer[] = layersOfPatches.map((elements, i) => ({
          id: `m${i}`,
          kind: 'module',
          entries: [{ op: 'patch', id: VIEW, elements }],
        }));
        const elements = resolveLayers([platformLayer(), ...layers]).components.get(VIEW)?.props['elements'];
        expect(Array.isArray(elements)).toBe(true);
        const list = elements as { id: string; width?: number; field?: string }[];
        // ids stay unique, base elements keep their fields, last width per id wins
        expect(new Set(list.map((e) => e.id)).size).toBe(list.length);
        expect(list.find((e) => e.id === 'e-name')?.field).toBe('name');
        const lastWidth = new Map<string, number>();
        for (const ps of layersOfPatches) for (const p of ps) lastWidth.set(p.id, p.width);
        for (const [id, w] of lastWidth) expect(list.find((e) => e.id === id)?.width).toBe(w);
      }),
    );
  });

  it('removing a layer reveals the one below', async () => {
    await fc.assert(
      fc.property(fc.array(label, { minLength: 2, maxLength: 5 }), fc.nat(), (labels, pick) => {
        const layers: Layer[] = labels.map((l, i) => ({
          id: `layer${i}`,
          kind: 'module',
          entries: [{ op: 'patch', id: 'object:crm.deal', props: { labelSingular: l } }],
        }));
        const removeAt = pick % layers.length;
        const remaining = layers.filter((_, i) => i !== removeAt);
        const withAll = resolveLayers([platformLayer(), ...layers]);
        const without = resolveLayers([platformLayer(), ...remaining]);
        const expected = remaining.length > 0 ? labels.filter((_, i) => i !== removeAt).at(-1) : 'Deal';
        expect(without.components.get('object:crm.deal')?.props['labelSingular']).toBe(expected);
        expect(withAll.components.get('object:crm.deal')?.props['labelSingular']).toBe(labels.at(-1));
      }),
    );
  });

  it('locked properties refuse edits from higher layers', async () => {
    await fc.assert(
      fc.property(label, (attempt) => {
        const tenant: Layer = {
          id: 'tenant',
          kind: 'tenant',
          entries: [{ op: 'patch', id: 'object:crm.deal', props: { description: attempt, key: 'crm.hacked' } }],
        };
        const r = resolveLayers([platformLayer(), tenant]);
        const deal = r.components.get('object:crm.deal');
        expect(deal?.props['description']).toBe('base');
        expect(deal?.props['key']).toBe('crm.deal');
        expect(
          r.issues
            .filter((i) => i.kind === 'lockedProperty')
            .map((i) => i.prop)
            .sort(),
        ).toEqual(['description', 'key']);
      }),
    );
  });

  it('reports duplicate definitions and orphan patches without applying them', () => {
    const dup: LayerEntry = {
      op: 'define',
      id: 'object:crm.deal',
      type: 'object',
      props: { key: 'crm.deal', labelSingular: 'X', labelPlural: 'Xs' },
    };
    const r = resolveLayers([
      platformLayer(),
      { id: 'tenant', kind: 'tenant', entries: [dup, { op: 'patch', id: 'object:crm.ghost', props: { labelSingular: 'G' } }] },
    ]);
    expect(r.components.get('object:crm.deal')?.props['labelSingular']).toBe('Deal');
    expect(r.issues.map((i) => i.kind).sort()).toEqual(['duplicateDefinition', 'orphanPatch']);
  });

  it('removeElements hides elements and position reorders', () => {
    const r = resolveLayers([
      platformLayer(),
      {
        id: 'tenant',
        kind: 'tenant',
        entries: [{ op: 'patch', id: VIEW, elements: [{ id: 'e-stage', field: 'stage', position: -1 }], removeElements: ['e-amount'] }],
      },
    ]);
    const ids = (r.components.get(VIEW)?.props['elements'] as { id: string }[]).map((e) => e.id);
    expect(ids).toEqual(['e-stage', 'e-name']);
  });
});

describe('three-way upgrade merge', () => {
  const oldModule: Layer = {
    id: 'mod:crm',
    kind: 'module',
    module: 'crm',
    version: '1.0.0',
    entries: [
      {
        op: 'define',
        id: 'object:crm.lead',
        type: 'object',
        props: { key: 'crm.lead', labelSingular: 'Lead', labelPlural: 'Leads', description: 'v1' },
        ownership: { labelPlural: 'tenantOwned' },
      },
    ],
  };
  const newModule: Layer = {
    ...oldModule,
    version: '2.0.0',
    entries: [
      {
        op: 'define',
        id: 'object:crm.lead',
        type: 'object',
        props: { key: 'crm.lead', labelSingular: 'Prospect', labelPlural: 'Prospects', description: 'v2' },
        ownership: { labelPlural: 'tenantOwned', description: 'locked' },
      },
    ],
  };
  const tenant: Layer = {
    id: 'tenant',
    kind: 'tenant',
    entries: [
      {
        op: 'patch',
        id: 'object:crm.lead',
        props: { labelSingular: 'Enquiry', labelPlural: 'Enquiries', description: 'mine', icon: 'star' },
      },
    ],
  };

  it('keeps tenant-owned and untouched-by-module values, drops newly locked ones, and reports conflicts', () => {
    const r = mergeUpgrade({ below: [], oldLayer: oldModule, newLayer: newModule, above: [], tenant });
    expect(r.conflicts).toEqual([
      { componentId: 'object:crm.lead', prop: 'labelSingular', base: 'Lead', module: 'Prospect', tenant: 'Enquiry' },
    ]);
    expect(r.notices).toContainEqual({ kind: 'propertyNowLocked', componentId: 'object:crm.lead', prop: 'description' });
    const kept = r.tenantEntries[0];
    expect(kept?.op === 'patch' ? kept.props : undefined).toEqual({ labelSingular: 'Enquiry', labelPlural: 'Enquiries', icon: 'star' });
  });

  it('applies resolutions', () => {
    const r = mergeUpgrade({
      below: [],
      oldLayer: oldModule,
      newLayer: newModule,
      above: [],
      tenant,
      resolutions: { [conflictKey('object:crm.lead', 'labelSingular')]: 'takeModule' },
    });
    expect(r.conflicts).toHaveLength(0);
    const kept = r.tenantEntries[0];
    expect(kept?.op === 'patch' ? kept.props : undefined).toEqual({ labelPlural: 'Enquiries', icon: 'star' });
  });
});
