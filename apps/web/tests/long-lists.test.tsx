/** What a busy workspace meets: more linked records than a list holds, and quantities that are decimals. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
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
  c(`object:shop.${key}`, 'object', { key: `shop.${key}`, labelSingular, labelPlural: `${labelSingular}s`, titleField: 'name' });
const field = (o: string, key: string, type: string, label: string, more: Record<string, unknown> = {}): Component =>
  c(`field:shop.${o}.${key}`, 'field', { object: `shop.${o}`, key, type, label, ...more });
const components: Component[] = [
  object('product', 'Product'),
  field('product', 'name', 'text', 'Name'),
  field('product', 'note', 'longText', 'Note'),
  object('sale', 'Sale'),
  field('sale', 'name', 'text', 'Number'),
  field('sale', 'status', 'status', 'Stage'),
  object('line', 'Line'),
  field('line', 'sale', 'relation', 'Sale', { target: 'shop.sale' }),
  field('line', 'product', 'relation', 'Product', { target: 'shop.product' }),
  field('line', 'quantity', 'decimal', 'Quantity'),
  c('flow:shop.sale', 'flow', { object: 'shop.sale', field: 'status', name: 'Sale', initial: 'open', states: { open: { label: 'Open' } } }),
  c('screen:shop.till', 'screen', {
    name: 'Till',
    elements: [
      { id: 'products', kind: 'tiles', object: 'shop.product' },
      {
        id: 'basket',
        kind: 'basket',
        object: 'shop.sale',
        lines: { object: 'shop.line', via: 'sale', item: 'product', quantity: 'quantity' },
      },
    ],
  }),
];
const product = (i: number): RecordJson => {
  const by = { type: 'user', id: 'u1' };
  const at = '2026-12-29T08:00:00Z';
  const values = { name: `Product ${String(i)}` };
  return { id: `p${String(i)}`, object: 'shop.product', version: 1, createdAt: at, updatedAt: at, createdBy: by, updatedBy: by, values };
};

let api: FakeApi;
const open = (at: string): void => {
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/w/${WS}/${at}`] })} />
    </Providers>,
  );
};

beforeEach(() => {
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
  api = new FakeApi({ version: 1, modules: [], components, tenantEntries: [] });
  api.canCreate = ['shop.sale', 'shop.line'];
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

it('finds a record to link to by searching when there are more than a list holds, and shows the chosen one', async () => {
  api.records = Array.from({ length: 230 }, (_, i) => product(i));
  open('o/shop.line?new=1&product=p225');
  const form = await screen.findByRole('dialog');
  const pick = (): HTMLElement => within(form).getByRole('combobox', { name: /Product/ });
  await waitFor(() => {
    expect(pick().textContent).toBe('Product 225');
  });
  fireEvent.click(pick());
  fireEvent.change(await screen.findByPlaceholderText('Find in products'), { target: { value: 'Product 219' } });
  fireEvent.click(await screen.findByRole('option', { name: 'Product 219' }));
  await waitFor(() => {
    expect(pick().textContent).toBe('Product 219');
  });
});

it('a till counts in exact numbers when the quantity is a decimal', async () => {
  api.records = [product(1)];
  const quantity = (): unknown => api.records.find((r) => r.object === 'shop.line')?.values['quantity'];
  open('s/shop.till');
  fireEvent.click(await screen.findByRole('button', { name: 'Product 1' }));
  await waitFor(() => {
    expect(quantity()).toBe('1');
  });
  fireEvent.click(await screen.findByRole('button', { name: 'One more Product 1' }));
  await waitFor(() => {
    expect(quantity()).toBe('2');
  });
});

it('saves what was typed in a field when the person goes elsewhere, and nothing after Escape', async () => {
  api.records = [product(1)];
  open('o/shop.product/p1');
  const saved = (): unknown => api.records[0]?.values['note'];
  const type = async (text: string): Promise<HTMLElement> => {
    fireEvent.click(await screen.findByRole('button', { name: /^Note/ }));
    const box = await screen.findByRole('textbox', { name: 'Note' });
    fireEvent.change(box, { target: { value: text } });
    return box;
  };
  fireEvent.keyDown(await type('changed my mind'), { key: 'Escape' });
  expect(saved()).toBeUndefined();
  fireEvent.blur(await type('Fragile'), { relatedTarget: null });
  await waitFor(() => {
    expect(saved()).toBe('Fragile');
  });
});
