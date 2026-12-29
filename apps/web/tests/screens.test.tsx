/** Work screens: a counter that asks for the table, and a queue served in the order it filled. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import { waited } from '../src/features/screens/queue';
import type { RecordJson } from '../src/shared/format/values';
import type { Component } from '../src/shared/metadata/metadata';
import { FakeApi } from './fake-api';

const WS = '0190f5a2-0000-7000-8000-000000000001';
const c = (id: string, type: Component['type'], props: Record<string, unknown>): Component => ({
  id,
  type,
  props,
  ownership: {},
  definedBy: 'tenant',
  propSources: {},
});
const object = (key: string, labelSingular: string): Component =>
  c(`object:cafe.${key}`, 'object', { key: `cafe.${key}`, labelSingular, labelPlural: `${labelSingular}s`, titleField: 'name' });
const field = (o: string, key: string, type: string, label: string, more: Record<string, unknown> = {}): Component =>
  c(`field:cafe.${o}.${key}`, 'field', { object: `cafe.${o}`, key, type, label, ...more });
const lines = { object: 'cafe.item', via: 'order', item: 'meal', quantity: 'quantity', amount: 'amount', only: 'cooked' };
const fields = ['table', 'note'];
const components: Component[] = [
  object('meal', 'Meal'),
  field('meal', 'name', 'text', 'Name'),
  field('meal', 'price', 'money', 'Price', { currency: 'KES' }),
  object('table', 'Table'),
  field('table', 'name', 'text', 'Name'),
  object('order', 'Order'),
  field('order', 'name', 'text', 'Number'),
  field('order', 'status', 'status', 'Stage'),
  field('order', 'table', 'relation', 'Table', { target: 'cafe.table' }),
  field('order', 'note', 'text', 'Note'),
  field('order', 'way', 'select', 'Way', { defaultValue: 'eatIn', options: [{ id: 'eatIn', label: 'Eat in' }] }),
  object('item', 'Item'),
  field('item', 'order', 'relation', 'Order', { target: 'cafe.order' }),
  field('item', 'meal', 'relation', 'Meal', { target: 'cafe.meal' }),
  field('item', 'quantity', 'decimal', 'Quantity'),
  field('item', 'price', 'money', 'Price', { fillFrom: 'meal.price', currency: 'KES' }),
  field('item', 'amount', 'money', 'Amount'),
  field('item', 'cooked', 'boolean', 'Cooked'),
  c('flow:cafe.order', 'flow', {
    object: 'cafe.order',
    field: 'status',
    name: 'Order',
    initial: 'open',
    states: {
      open: { label: 'Waiting', on: { qualify: { target: 'qualified' }, win: { target: 'won' } } },
      qualified: { label: 'Cooking' },
    },
  }),
  c('screen:cafe.counter', 'screen', {
    name: 'New order',
    elements: [
      { id: 'meals', kind: 'tiles', object: 'cafe.meal' },
      { id: 'basket', kind: 'basket', object: 'cafe.order', fields, lines },
    ],
  }),
  c('screen:cafe.kitchen', 'screen', {
    name: 'Kitchen',
    elements: [{ id: 'cook', kind: 'queue', label: 'To cook', object: 'cafe.order', stages: ['open', 'qualified'], fields, lines }],
  }),
];
const kes = (amount: string) => ({ amount, currency: 'KES' });
const record = (key: string, id: string, values: Record<string, unknown>, createdAt = '2026-12-29T08:00:00Z'): RecordJson => {
  const by = { type: 'user', id: 'u1' };
  return { id, object: `cafe.${key}`, version: 1, createdAt, updatedAt: createdAt, createdBy: by, updatedBy: by, values };
};

let api: FakeApi;
const open = (at: string): void => {
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/w/${WS}/${at}`] })} />
    </Providers>,
  );
};
const ofObject = (key: string): RecordJson[] => api.records.filter((r) => r.object === `cafe.${key}`);

beforeEach(() => {
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
  api = new FakeApi({ version: 1, modules: [], components, tenantEntries: [] });
  api.canCreate = ['cafe.order', 'cafe.item'];
  api.records = [
    record('meal', 'm1', { name: 'Pilau', price: { amount: '350', currency: 'KES' } }),
    record('meal', 'm2', { name: 'Soda' }),
    record('table', 't4', { name: 'Table 4' }),
  ];
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('a counter', () => {
  it('starts an order as its form would, counts in exact numbers and saves the note when it is left', async () => {
    open('s/cafe.counter');
    fireEvent.click(await screen.findByRole('button', { name: 'Pilau' }));
    await waitFor(() => {
      expect(ofObject('item')).toHaveLength(1);
    });
    const [order] = ofObject('order');
    expect(order?.values).toMatchObject({ way: 'eatIn' });
    // A decimal is written as text: "1", not 1.
    expect(ofObject('item')[0]?.values).toMatchObject({ order: order?.id, meal: 'm1', quantity: '1' });
    fireEvent.click(await screen.findByRole('button', { name: 'One more Pilau' }));
    await waitFor(() => {
      expect(ofObject('item')[0]?.values['quantity']).toBe('2');
    });
    const note = await screen.findByLabelText('Note');
    fireEvent.change(note, { target: { value: 'No onions' } });
    fireEvent.blur(note);
    await waitFor(() => {
      expect(ofObject('order')[0]?.values['note']).toBe('No onions');
    });
  });

  it('can start with the table, before anything is chosen', async () => {
    open('s/cafe.counter');
    const note = await screen.findByLabelText('Note');
    fireEvent.change(note, { target: { value: 'Birthday' } });
    fireEvent.blur(note);
    await waitFor(() => {
      expect(ofObject('order')).toHaveLength(1);
    });
    expect(ofObject('order')[0]?.values).toMatchObject({ way: 'eatIn', note: 'Birthday' });
  });
});

describe('a queue', () => {
  beforeEach(() => {
    api.records.push(
      record('order', 'late', { name: 'ORD-2', status: 'open', note: 'No onions' }, '2026-12-29T08:10:00Z'),
      record('order', 'early', { name: 'ORD-1', status: 'open', table: 't4' }, '2026-12-29T08:01:00Z'),
      record('order', 'gone', { name: 'ORD-0', status: 'won' }, '2026-12-29T07:00:00Z'),
      record('item', 'i1', { order: 'early', meal: 'm1', quantity: '2', amount: kes('700'), cooked: true }),
      record('item', 'i2', { order: 'early', meal: 'm2', quantity: '1', amount: kes('60'), cooked: false }),
    );
  });

  it('shows who came first, what to make and what was asked, and nothing that is done', async () => {
    open('s/cafe.kitchen');
    const cards = await screen.findAllByRole('listitem', { name: /ORD/ });
    expect(cards.map((x) => x.getAttribute('aria-label'))).toEqual(['ORD-1', 'ORD-2']);
    const [first, second] = cards;
    if (!first || !second) throw new Error('two cards');
    expect(await within(first).findByText('Pilau')).toBeTruthy();
    expect(within(first).getByText('2 ×')).toBeTruthy();
    expect(await within(first).findByText('Table 4')).toBeTruthy();
    // The kitchen does not make the soda.
    expect(within(first).queryByText('Soda')).toBeNull();
    expect(within(second).getByText('No onions')).toBeTruthy();
  });

  it('offers only the moves that can be made now', async () => {
    open('s/cafe.kitchen');
    const card = await screen.findByRole('listitem', { name: 'ORD-1' });
    fireEvent.click(await within(card).findByRole('button', { name: 'Qualify' }));
    expect(within(card).queryByRole('button', { name: 'win' })).toBeNull();
    await waitFor(() => {
      expect(api.records.find((r) => r.id === 'early')?.values['status']).toBe('qualified');
    });
  });

  it('says how long each has waited', () => {
    const at = Date.parse('2026-12-29T10:00:00Z');
    expect(waited('2026-12-29T09:59:30Z', at)).toBe('Just now');
    expect(waited('2026-12-29T09:48:00Z', at)).toBe('12 min');
    expect(waited('2026-12-29T08:55:00Z', at)).toBe('1 h 05 min');
    // A clock that runs ahead does not make it negative.
    expect(waited('2026-12-29T10:01:00Z', at)).toBe('Just now');
  });
});

it('a form shows what a field left empty will take from the record picked beside it', async () => {
  open('o/cafe.item?new=1&meal=m1');
  const form = await screen.findByRole('dialog');
  await waitFor(() => {
    expect(within(form).getByLabelText('Price').getAttribute('placeholder')).toBe('350');
  });
});

it('finds a record to link to by searching when there are more than a list holds, and shows the chosen one', async () => {
  api.records = Array.from({ length: 230 }, (_, i) => record('meal', `m${String(i)}`, { name: `Meal ${String(i)}` }));
  open('o/cafe.item?new=1&meal=m225');
  const form = await screen.findByRole('dialog');
  const pick = (): HTMLElement => within(form).getByRole('combobox', { name: /Meal/ });
  await waitFor(() => {
    expect(pick().textContent).toBe('Meal 225');
  });
  fireEvent.click(pick());
  fireEvent.change(await screen.findByPlaceholderText('Find in meals'), { target: { value: 'Meal 219' } });
  fireEvent.click(await screen.findByRole('option', { name: 'Meal 219' }));
  await waitFor(() => {
    expect(pick().textContent).toBe('Meal 219');
  });
});
