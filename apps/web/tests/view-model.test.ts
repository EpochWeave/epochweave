import { describe, expect, it } from 'vitest';
import { WorkspaceMeta, type Component } from '../src/shared/metadata/metadata';
import {
  CONDITIONS,
  defaultView,
  fromProps,
  hasValue,
  prefillFromFilters,
  sameView,
  toApiFilter,
  toProps,
} from '../src/features/records/views/view-model';

const c = (id: string, type: Component['type'], props: Record<string, unknown>): Component => ({
  id,
  type,
  props,
  ownership: {},
  definedBy: 'tenant',
  propSources: {},
});
const meta = new WorkspaceMeta({
  version: 1,
  modules: [],
  components: [
    c('object:crm.deal', 'object', { key: 'crm.deal', labelSingular: 'Deal', labelPlural: 'Deals' }),
    c('field:crm.deal.name', 'field', { object: 'crm.deal', key: 'name', type: 'text', label: 'Name' }),
    c('field:crm.deal.amount', 'field', { object: 'crm.deal', key: 'amount', type: 'money', label: 'Amount' }),
    c('field:crm.deal.size', 'field', {
      object: 'crm.deal',
      key: 'size',
      type: 'select',
      label: 'Size',
      options: [{ id: 's', label: 'Small' }],
    }),
    c('field:crm.deal.tags', 'field', { object: 'crm.deal', key: 'tags', type: 'multiSelect', label: 'Tags' }),
    c('field:crm.deal.closed', 'field', { object: 'crm.deal', key: 'closed', type: 'date', label: 'Closed' }),
    c('field:crm.deal.won', 'field', { object: 'crm.deal', key: 'won', type: 'boolean', label: 'Won' }),
  ],
  tenantEntries: [],
});
const typeOf = (k: string) => meta.field('crm.deal', k)?.props.type;

describe('view model', () => {
  it('offers the conditions of the spec per field type', () => {
    expect(CONDITIONS.money).toEqual(['is', 'isNot', 'moreThan', 'atLeast', 'lessThan', 'atMost', 'isEmpty', 'isNotEmpty']);
    expect(CONDITIONS.boolean).toEqual(['isYes', 'isNo']);
  });

  it('keeps what may hold instead, and leaves out what is not complete', () => {
    const either = {
      field: 'size',
      condition: 'anyOf',
      value: ['s'],
      or: [
        { field: 'closed', condition: 'before', value: '2027-01-01' },
        { field: 'won', condition: 'isNo' },
      ],
    } as const;
    expect(toApiFilter([either], typeOf)).toEqual([
      {
        field: 'size',
        op: 'in',
        value: ['s'],
        or: [
          { field: 'closed', op: 'lt', value: '2027-01-01' },
          { field: 'won', op: 'neq', value: true },
        ],
      },
    ]);
    const state = { ...defaultView(meta, 'crm.deal'), filters: [either] };
    expect(fromProps(meta, 'crm.deal', toProps('crm.deal', state, typeOf)).filters).toEqual([either]);
    // The first one without a value: the other takes its place.
    const open = { field: 'name', condition: 'contains', value: '', or: [{ field: 'won', condition: 'isYes' }] } as const;
    expect(toApiFilter([open], typeOf)).toEqual([{ field: 'won', op: 'eq', value: true }]);
    expect(sameView({ ...state, filters: [open] }, { ...state, filters: [{ field: 'won', condition: 'isYes' }] })).toBe(true);
    expect(prefillFromFilters([either], (k) => meta.field('crm.deal', k))).toEqual({});
  });

  it('turns conditions into API filters and leaves incomplete ones out', () => {
    expect(
      toApiFilter(
        [
          { field: 'name', condition: 'notContains', value: 'test' },
          { field: 'amount', condition: 'atLeast', value: '1,000' },
          { field: 'size', condition: 'noneOf', value: ['s'] },
          { field: 'tags', condition: 'anyOf', value: ['a', 'b'] },
          { field: 'won', condition: 'isNo' },
          { field: 'name', condition: 'contains', value: '  ' },
          { field: 'size', condition: 'isEmpty' },
        ],
        typeOf,
      ),
    ).toEqual([
      { field: 'name', op: 'notContains', value: 'test' },
      { field: 'amount', op: 'gte', value: '1000' },
      { field: 'size', op: 'notIn', value: ['s'] },
      { field: 'tags', op: 'contains', value: ['a', 'b'] },
      // An empty checkbox counts as no.
      { field: 'won', op: 'neq', value: true },
      { field: 'size', op: 'isNull', value: true },
    ]);
    expect(hasValue({ field: 'size', condition: 'anyOf', value: [] })).toBe(false);
  });

  it('reads a saved yes/no filter by its operator: "not yes" is no, "not no" is yes', () => {
    const props = (op: 'eq' | 'neq', value: boolean) => ({
      object: 'crm.deal',
      name: 'V',
      kind: 'table' as const,
      elements: [],
      filter: [{ field: 'won', op, value }],
    });
    const condition = (op: 'eq' | 'neq', value: boolean) => fromProps(meta, 'crm.deal', props(op, value)).filters[0]?.condition;
    expect([condition('eq', true), condition('neq', false), condition('eq', false), condition('neq', true)]).toEqual([
      'isYes',
      'isYes',
      'isNo',
      'isNo',
    ]);
  });

  it('reads one choice as a choice of one, so that it shows by its label', () => {
    const read = (op: 'eq' | 'neq') =>
      fromProps(meta, 'crm.deal', {
        object: 'crm.deal',
        name: 'V',
        kind: 'table',
        elements: [],
        filter: [{ field: 'size', op, value: 's' }],
      }).filters[0];
    expect(read('eq')).toEqual({ field: 'size', condition: 'anyOf', value: ['s'] });
    expect(read('neq')).toEqual({ field: 'size', condition: 'noneOf', value: ['s'] });
  });

  it('asks for exactly what a view stored, whatever the comparison', () => {
    const filter = (['eq', 'neq', 'gt', 'gte', 'lt', 'lte'] as const).flatMap((op) => [
      { field: 'amount', op, value: '0' },
      ...(op === 'neq' ? [] : [{ field: 'closed', op, value: '2027-01-04' }]),
    ]);
    const state = fromProps(meta, 'crm.deal', { object: 'crm.deal', name: 'Owed', kind: 'table', elements: [], filter });
    expect(toApiFilter(state.filters, typeOf)).toEqual(filter);
  });

  it('stores a view and reads it back the same', () => {
    const state = {
      ...defaultView(meta, 'crm.deal'),
      name: 'Big deals',
      filters: [{ field: 'amount', condition: 'atLeast' as const, value: '1000' }],
      sorts: [{ field: 'amount', direction: 'desc' as const }],
      groupBy: 'size',
    };
    const back = fromProps(meta, 'crm.deal', toProps('crm.deal', state, typeOf));
    expect(sameView(back, state)).toBe(true);
    expect(back.columns[0]).toEqual({ field: 'name' });
  });

  it('prefills new records from single-value filters, but never a status', () => {
    expect(
      prefillFromFilters(
        [
          { field: 'size', condition: 'anyOf', value: ['s'] },
          { field: 'won', condition: 'isYes' },
          { field: 'name', condition: 'contains', value: 'x' },
        ],
        (k) => meta.field('crm.deal', k),
      ),
    ).toEqual({ size: 's', won: true });
  });
});
