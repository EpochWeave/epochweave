/** A check of a figure that other records make: whether those may break it is chosen in the Builder. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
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
const field = (key: string, type: string, label: string): Component =>
  c(`field:shop.item.${key}`, 'field', { object: 'shop.item', key, type, label });
const model = (key: string, input: string, formula: string, more: Record<string, unknown> = {}): Component =>
  c(`model:shop.item.${key}`, 'model', {
    name: key,
    object: 'shop.item',
    purpose: 'calculation',
    on: 'save',
    outputs: [key],
    elements: [
      { id: input, kind: 'input', name: input, type: 'number' },
      { id: key, kind: 'value', name: key, formula },
    ],
    ...more,
  });
const components = [
  c('object:shop.item', 'object', { key: 'shop.item', labelSingular: 'Item', labelPlural: 'Items', titleField: 'name' }),
  field('name', 'text', 'Name'),
  field('reorder', 'integer', 'Reorder at'),
  field('moved', 'integer', 'Moved'),
  field('left', 'integer', 'Left'),
  model('left', 'moved', 'moved'),
  model('moved', 'sum', 'sum', {
    aggregates: { sum: { measure: 'sum', object: 'shop.item', field: 'reorder', where: [{ field: 'name', op: 'eq', this: 'id' }] } },
  }),
];

let api: FakeApi;
beforeEach(() => {
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
  api = new FakeApi({ version: 1, modules: [], components, tenantEntries: [] });
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/w/${WS}/builder/shop.item`] })} />
    </Providers>,
  );
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

it('refuses other records from the start, only for such a figure, and can be turned off', async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Add checks' }));
  const form = await screen.findByRole('dialog');
  const choose = async (box: string, option: string): Promise<void> => {
    fireEvent.click(within(form).getByRole('combobox', { name: box }));
    fireEvent.click(await screen.findByRole('option', { name: option }));
  };
  const others = (): HTMLElement | null => within(form).queryByRole('checkbox', { name: /Refuse other records/ });
  const saved = async (): Promise<string> => {
    fireEvent.click(within(form).getByRole('button', { name: 'Save checks' }));
    let sent = '';
    await waitFor(() => {
      sent = JSON.stringify(api.calls.findLast((x) => x.name === 'metadata.apply')?.input);
      expect(sent).toContain('check1');
    });
    return sent;
  };
  if (within(form).queryByRole('combobox', { name: 'Field of check 1' }) === null)
    fireEvent.click(within(form).getByRole('button', { name: 'Add a check' }));
  await choose('Field of check 1', 'Reorder at');
  expect(others()).toBeNull();
  await choose('Field of check 1', 'Left');
  expect(others()?.getAttribute('aria-checked')).toBe('true');
  await choose('Comparison of check 1', 'is at least');
  fireEvent.change(within(form).getByRole('textbox', { name: 'Value of check 1' }), { target: { value: '0' } });
  expect(others()?.getAttribute('aria-checked')).toBe('true');
  const box = others();
  if (box) fireEvent.click(box);
  expect(others()?.getAttribute('aria-checked')).toBe('false');
  if (box) fireEvent.click(box);
  expect(await saved()).toContain('"alwaysHold":["check1"]');
});
