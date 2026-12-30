/** What a form says about a value that is copied, needed or asked for only sometimes. */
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
const pick = (required: boolean): Component =>
  field('payment', 'paidBy', 'select', 'Paid by', {
    required,
    options: [
      { id: 'cash', label: 'Cash' },
      { id: 'card', label: 'Card' },
    ],
  });
const components = (required: boolean): Component[] => [
  object('bill', 'Bill'),
  field('bill', 'name', 'text', 'Number'),
  field('bill', 'due', 'money', 'Due', { currency: 'KES' }),
  object('payment', 'Payment'),
  field('payment', 'name', 'text', 'Name'),
  field('payment', 'bill', 'relation', 'Bill', { target: 'shop.bill' }),
  field('payment', 'amount', 'money', 'Amount', { currency: 'KES', required: true, fillFrom: 'bill.due' }),
  field('payment', 'reference', 'text', 'Reference'),
  pick(required),
];
const bill = (id: string, due?: string): RecordJson => {
  const by = { type: 'user', id: 'u1' };
  const at = '2026-12-29T08:00:00Z';
  const values = { name: id, ...(due !== undefined ? { due: { amount: due, currency: 'KES' } } : {}) };
  return { id, object: 'shop.bill', version: 1, createdAt: at, updatedAt: at, createdBy: by, updatedBy: by, values };
};

let api: FakeApi;
const open = (at: string, required = true): void => {
  api = new FakeApi({ version: 1, modules: [], components: components(required), tenantEntries: [] });
  api.canCreate = ['shop.payment'];
  api.records = [bill('b1', '1300'), bill('b2')];
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/w/${WS}/${at}`] })} />
    </Providers>,
  );
};

beforeEach(() => {
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

it('shows what a copied field will hold, once the record it comes from is picked', async () => {
  open('o/shop.payment?new=1&bill=b1');
  const form = await screen.findByRole('dialog');
  await waitFor(() => {
    expect(within(form).getByLabelText(/^Amount/)).toHaveProperty('placeholder', '1,300');
  });
  cleanup();
  open('o/shop.payment?new=1&bill=b2');
  expect(within(await screen.findByRole('dialog')).getByLabelText(/^Amount/)).toHaveProperty('placeholder', 'Automatic');
});

it('lets a choice go with a second tap, unless one is needed', async () => {
  const twice = async (): Promise<string | null> => {
    const cash = within(await screen.findByRole('dialog')).getByRole('radio', { name: 'Cash' });
    fireEvent.click(cash);
    fireEvent.click(cash);
    return cash.getAttribute('aria-checked');
  };
  open('o/shop.payment?new=1');
  expect(await twice()).toBe('true');
  cleanup();
  open('o/shop.payment?new=1', false);
  expect(await twice()).toBe('false');
});

it('asks for a field only when another holds a value', async () => {
  open('builder/shop.payment');
  fireEvent.click(await screen.findByRole('button', { name: 'Add checks' }));
  const form = await screen.findByRole('dialog');
  const choose = async (box: string, option: string): Promise<void> => {
    fireEvent.click(within(form).getByRole('combobox', { name: box }));
    fireEvent.click(await screen.findByRole('option', { name: option }));
  };
  if (within(form).queryByRole('combobox', { name: 'Field of check 1' }) === null)
    fireEvent.click(within(form).getByRole('button', { name: 'Add a check' }));
  await choose('Field of check 1', 'Reference');
  await choose('Comparison of check 1', 'is filled in');
  fireEvent.click(within(form).getByRole('button', { name: 'Ask check 1 only when' }));
  await choose('Field of condition 1 of check 1', 'Paid by');
  await choose('Comparison of condition 1 of check 1', 'is');
  await choose('Value of condition 1 of check 1', 'Card');
  expect(within(form).getByDisplayValue('Reference must be filled in when Paid by is Card')).toBeTruthy();
  fireEvent.click(within(form).getByRole('button', { name: 'Save checks' }));
  await waitFor(() => {
    expect(JSON.stringify(api.calls.findLast((x) => x.name === 'metadata.apply')?.input)).toContain('paidBy');
  });
});
