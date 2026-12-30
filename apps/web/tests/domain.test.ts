import { describe, expect, it } from 'vitest';
import { changeProps, defineField, keyFromLabel, removeComponent, restoreProps } from '../src/shared/metadata/changes';
import {
  WorkspaceMeta,
  flowStates,
  layerName,
  movesInOrder,
  optionMark,
  type Component,
  type ResolvedMetadata,
} from '../src/shared/metadata/metadata';
import { displayValue, fromDraft, toDraft } from '../src/shared/format/values';
import { variablesAt } from '../src/features/workflows/domain/variables';
import { durationText, newStepId, stepText, triggerText, valueFrom } from '../src/features/workflows/domain/workflows';
import { flowOrder } from '../src/features/records/record-page';

const c = (
  id: string,
  type: Component['type'],
  props: Record<string, unknown>,
  definedBy = 'tenant',
  propSources: Record<string, string> = {},
): Component => ({
  id,
  type,
  props,
  ownership: {},
  definedBy,
  propSources,
});

const resolved: ResolvedMetadata = {
  version: 4,
  modules: [{ key: 'crm', version: '1.0.0' }],
  components: [
    c('object:crm.deal', 'object', { key: 'crm.deal', labelSingular: 'Deal', labelPlural: 'Deals' }, 'module:crm', {
      labelPlural: 'tenant',
    }),
    c('field:crm.deal.name', 'field', { object: 'crm.deal', key: 'name', type: 'text', label: 'Name' }, 'module:crm'),
    c('field:crm.deal.amount', 'field', { object: 'crm.deal', key: 'amount', type: 'money', label: 'Amount' }, 'module:crm'),
    c('field:crm.deal.status', 'field', { object: 'crm.deal', key: 'status', type: 'status', label: 'Status' }, 'module:crm'),
    c('field:crm.deal.secret', 'field', { object: 'crm.deal', key: 'secret', type: 'text', label: 'Secret', hidden: true }, 'module:crm'),
    c('object:custom.site', 'object', { key: 'custom.site', labelSingular: 'Site', labelPlural: 'Sites', hidden: true }),
  ],
  tenantEntries: [{ op: 'patch', id: 'object:crm.deal', props: { labelPlural: 'Opportunities' } }],
};
const meta = new WorkspaceMeta(resolved);

describe('workspace metadata', () => {
  it('lists only visible objects and fields, and picks the naming field', () => {
    expect(meta.objects().map((o) => o.props.key)).toEqual(['crm.deal']);
    expect(meta.allObjects()).toHaveLength(2);
    expect(meta.fields('crm.deal').map((f) => f.props.key)).toEqual(['name', 'amount', 'status']);
    expect(meta.titleField('crm.deal')?.props.key).toBe('name');
  });

  it('never asks people to type a status; it moves through transitions', () => {
    expect(meta.formFields('crm.deal').map((f) => f.props.key)).toEqual(['name', 'amount']);
  });

  it('names layers in plain words', () => {
    expect(layerName('tenant')).toBe('This workspace');
    expect(layerName('module:crm')).toBe('Module crm');
  });
});

describe('changes', () => {
  it('derives keys from labels', () => {
    expect(keyFromLabel('Due date')).toBe('dueDate');
    expect(keyFromLabel('1. Contact phone!')).toBe('contactPhone');
    expect(keyFromLabel('2nd line')).toBe('ndLine');
    expect(keyFromLabel('123')).toBe('');
    expect(keyFromLabel('Café owner')).toBe('cafeOwner');
  });

  it('patches a module component and keeps earlier workspace changes', () => {
    const deal = meta.object('crm.deal');
    expect(deal).toBeDefined();
    if (!deal) return;
    expect(changeProps(meta, deal, { labelSingular: 'Opportunity' })).toEqual({
      op: 'upsertEntry',
      entry: { op: 'patch', id: 'object:crm.deal', props: { labelPlural: 'Opportunities', labelSingular: 'Opportunity' } },
    });
  });

  it('restores the module value by dropping the workspace patch', () => {
    const deal = meta.object('crm.deal');
    if (!deal) throw new Error('missing');
    expect(restoreProps(meta, deal, ['labelPlural'])).toEqual({ op: 'removeEntry', id: 'object:crm.deal' });
  });

  it('deletes what the workspace defined, and hides what a module defined', () => {
    const site = meta.object('custom.site');
    const name = meta.field('crm.deal', 'name');
    if (!site || !name) throw new Error('missing');
    expect(removeComponent(meta, site)).toEqual({ op: 'removeEntry', id: 'object:custom.site' });
    expect(removeComponent(meta, name)).toEqual({
      op: 'upsertEntry',
      entry: { op: 'patch', id: 'field:crm.deal.name', props: { hidden: true } },
    });
    expect(defineField('custom.site', { key: 'code', type: 'text', label: 'Code' }).op).toBe('upsertEntry');
  });
});

describe('values', () => {
  const money = { key: 'amount', type: 'money' as const, label: 'Amount' };
  it('round-trips money as exact text', () => {
    const d = toDraft(money, { amount: '1500.50', currency: 'KES' });
    expect(fromDraft(money, d)).toEqual({ ok: true, value: { amount: '1500.50', currency: 'KES' } });
    expect(fromDraft(money, { amount: '1,234.5', currency: 'kes' })).toEqual({ ok: true, value: { amount: '1234.5', currency: 'KES' } });
    expect(fromDraft(money, { amount: 'lots', currency: 'KES' })).toEqual({ ok: false, error: 'Enter an amount, such as 1500.00' });
  });

  it('says what a required field needs', () => {
    expect(fromDraft({ key: 'name', type: 'text', label: 'Name', required: true }, '')).toEqual({ ok: false, error: 'Enter name' });
    expect(fromDraft({ key: 'n', type: 'integer', label: 'Count' }, '1.5')).toEqual({ ok: false, error: 'Enter a whole number' });
    expect(fromDraft({ key: 'n', type: 'decimal', label: 'Rate' }, '0.075')).toEqual({ ok: true, value: '0.075' });
  });

  it('shows a number that names something as its digits', () => {
    const year = { key: 'y', type: 'integer' as const, label: 'Year' };
    expect(displayValue(year, '2026', { timeZone: 'UTC' })).toBe('2,026');
    expect(displayValue({ ...year, plain: true }, '2026', { timeZone: 'UTC' })).toBe('2026');
  });

  it('shows choices by label and relations by title', () => {
    const f = { key: 's', type: 'select' as const, label: 'Size', options: [{ id: 'l', label: 'Large' }] };
    expect(displayValue(f, 'l', { timeZone: 'UTC' })).toBe('Large');
    expect(displayValue({ key: 'r', type: 'relation', label: 'Owner' }, 'id-1', { timeZone: 'UTC', relationTitle: () => 'Wanjiku' })).toBe(
      'Wanjiku',
    );
  });
});

describe('status flow order', () => {
  it('follows transitions from the initial state, then lists the rest', () => {
    const flow = c('flow:crm.deal', 'flow', {
      object: 'crm.deal',
      field: 'status',
      name: 'Deal stages',
      initial: 'open',
      states: {
        lost: { type: 'final', label: 'Lost' },
        won: { type: 'final', label: 'Won' },
        open: { label: 'Open', on: { qualify: { target: 'qualified' } } },
        qualified: { label: 'Qualified', on: { win: { target: 'won' }, lose: { target: 'lost' } } },
        parked: { label: 'Parked' },
      },
    }) as Parameters<typeof flowOrder>[0];
    expect(flowOrder(flow).map((s) => s.key)).toEqual(['open', 'qualified', 'won', 'lost', 'parked']);
    expect(flowOrder(flow).find((s) => s.key === 'won')?.final).toBe(true);
  });
});

describe('option marks', () => {
  it('marks status options by their place in the flow unless metadata names a colour', () => {
    const deals = new WorkspaceMeta({
      version: 1,
      modules: [],
      tenantEntries: [],
      components: [
        c('field:crm.deal.status', 'field', { object: 'crm.deal', key: 'status', label: 'Stage', type: 'status' }),
        c('flow:crm.deal', 'flow', {
          object: 'crm.deal',
          name: 'Deal stages',
          initial: 'open',
          states: {
            open: { label: 'Open', on: { win: { target: 'won' }, lose: { target: 'lost' } } },
            won: { type: 'final', label: 'Won', color: 'settled' },
            lost: { type: 'final', label: 'Lost' },
          },
        }),
      ],
    });
    const marks = Object.fromEntries((deals.field('crm.deal', 'status')?.props.options ?? []).map((o) => [o.id, optionMark(o.color)]));
    expect(marks).toEqual({
      open: { tone: 'neutral', shape: 'ring' },
      won: { tone: 'settled', shape: 'dot' },
      lost: { tone: 'neutral', shape: 'square' },
    });
    expect(optionMark('chartreuse')).toEqual({ tone: 'neutral', shape: 'dot' });
    // Plain colour names from modules get the design's tones.
    expect(['green', 'amber', 'red', 'blue', 'grey'].map((c) => optionMark(c).tone)).toEqual([
      'settled',
      'attention',
      'refused',
      'info',
      'neutral',
    ]);
  });
});

describe('workflows', () => {
  it('describes triggers and steps in words, and offers the data before each step', () => {
    const w = {
      name: 'Follow up',
      trigger: { type: 'recordEvent' as const, object: 'crm.deal', event: 'updated' as const },
      steps: [
        { id: 'ok', type: 'approval' as const, title: 'Approve', assignees: { roles: ['owner'] } },
        { id: 'wait', type: 'delay' as const, for: 'P2D' },
      ],
    };
    expect(triggerText(meta, w.trigger)).toBe('When a deal is updated');
    expect(w.steps.map((s) => stepText(meta, s))).toEqual(['Ask for approval: Approve', 'Wait 2 days']);
    const paths = variablesAt(meta, w, w.steps[1]?.id).map((v) => v.path);
    expect(paths).toEqual(expect.arrayContaining(['record.name', 'before.amount', 'ok.decision']));
    expect(paths).not.toContain('record.secret');
    expect(variablesAt(meta, w, w.steps[0]?.id).map((v) => v.path)).not.toContain('ok.decision');
    expect(newStepId(w.steps, 'approval')).toBe('approval');
    expect(newStepId([...w.steps, { id: 'approval', type: 'delay', for: 'PT1H' }], 'approval')).toBe('approval2');
    expect(durationText('PT90M')).toBe('90 minutes');
    expect(valueFrom('42', false)).toBe(42);
    expect(valueFrom('record.name', true)).toEqual({ $formula: 'record.name' });
    expect(valueFrom('  ', false)).toBeUndefined();
  });
});

describe('the stages of a flow the workspace made', () => {
  // As Postgres gives it back: the keys of each JSON object sorted, not as they were written.
  const states: Record<string, { type?: 'final'; on?: Record<string, { target: string }> }> = {
    dry: { on: { fold: { target: 'ready' }, iron: { target: 'iron' } } },
    iron: { on: { done: { target: 'ready' } } },
    wash: { on: { dry: { target: 'dry' } } },
    gone: { type: 'final' },
    ready: { on: { again: { target: 'wash' }, collect: { target: 'gone' } } },
    dropped: { type: 'final' },
    received: { on: { cancel: { target: 'dropped' }, iron: { target: 'iron' }, wash: { target: 'wash' } } },
  };
  const order = ['received', 'wash', 'dry', 'iron', 'ready', 'gone', 'dropped'];
  const flowOf = (choices: readonly string[], definedBy = 'tenant') =>
    new WorkspaceMeta({
      version: 1,
      modules: [],
      components: [
        c('object:custom.order', 'object', { key: 'custom.order', labelSingular: 'Order', labelPlural: 'Orders' }, definedBy),
        c(
          'field:custom.order.stage',
          'field',
          { object: 'custom.order', key: 'stage', type: 'status', label: 'Stage', options: choices.map((id) => ({ id, label: id })) },
          definedBy,
        ),
        c('flow:custom.order', 'flow', { object: 'custom.order', field: 'stage', name: 'Order', initial: 'received', states }, definedBy),
      ],
      tenantEntries: [],
    }).flows('custom.order')[0];
  const moves = (from: string) => Object.entries(states[from]?.on ?? {}).map(([event, t]) => ({ event, from, to: t.target }));

  it('stand in the order of the choices, as on the board', () => {
    const flow = flowOf(order);
    expect(flow && flowStates(flow).map((s) => s.key)).toEqual(order);
  });

  it('follow the moves when the choices leave one out', () => {
    const flow = flowOf(order.slice(1));
    expect(flow && flowStates(flow).map((s) => s.key)[0]).toBe('received');
    expect(flow && flowStates(flow)).toHaveLength(order.length);
  });

  it('offer the next stage first, then later ones, and going back last', () => {
    const flow = flowOf(order);
    expect(movesInOrder(flow, moves('received')).map((m) => m.event)).toEqual(['wash', 'iron', 'cancel']);
    expect(movesInOrder(flow, moves('dry')).map((m) => m.event)).toEqual(['iron', 'fold']);
    expect(movesInOrder(flow, moves('ready')).map((m) => m.event)).toEqual(['collect', 'again']);
  });

  it('keep the order a module wrote its moves in', () => {
    expect(movesInOrder(flowOf(order, 'module:laundry'), moves('received')).map((m) => m.event)).toEqual(['cancel', 'iron', 'wash']);
  });
});
