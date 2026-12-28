/** Calculated fields in the Builder: writing one, the help it gives, and changing or removing it. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { calculationId, calculationModel, type Calculation, type FieldProps } from '@ew/shared/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import { calculationOf, fieldChoices, freeKey, linkedChoices, sumLabel, sumName } from '../src/features/builder/domain/calculations';
import { WorkspaceMeta, type Component, type ResolvedMetadata } from '../src/shared/metadata/metadata';
import { FakeApi } from './fake-api';

const WS = '0190f5a2-0000-7000-8000-000000000001';
const ORDER = '0190f5a2-0000-7000-8000-0000000000a1';
const comp = (id: string, type: Component['type'], props: object, definedBy = 'tenant'): Component => ({
  id,
  type,
  props: { ...props },
  ownership: {},
  definedBy,
  propSources: {},
});
const object = (key: string, one: string, many: string): Component =>
  comp(`object:shop.${key}`, 'object', { key: `shop.${key}`, labelSingular: one, labelPlural: many });
const FIELDS: FieldProps[] = [
  { object: 'shop.order', key: 'name', type: 'text', label: 'Name' },
  { object: 'shop.order', key: 'deposit', type: 'money', label: 'Deposit' },
  { object: 'shop.order', key: 'photo', type: 'image', label: 'Photo' },
  { object: 'shop.line', key: 'order', type: 'relation', label: 'Order', target: 'shop.order', parent: true },
  { object: 'shop.line', key: 'item', type: 'text', label: 'Item' },
  { object: 'shop.line', key: 'amount', type: 'money', label: 'Amount' },
  { object: 'shop.payment', key: 'order', type: 'relation', label: 'Order', target: 'shop.order' },
  { object: 'shop.payment', key: 'paid', type: 'money', label: 'Paid' },
  { object: 'shop.payment', key: 'status', type: 'status', label: 'Status' },
];
const base: Component[] = [
  object('order', 'Order', 'Orders'),
  object('line', 'Line', 'Lines'),
  object('payment', 'Payment', 'Payments'),
  ...FIELDS.map((f) => comp(`field:${f.object}.${f.key}`, 'field', f)),
  comp('flow:shop.payment', 'flow', {
    object: 'shop.payment',
    field: 'status',
    name: 'Payment',
    initial: 'open',
    states: { open: { label: 'Open', on: { settle: { target: 'done' } } }, done: { label: 'Settled' } },
  }),
];
const LINES: Calculation = {
  field: 'total',
  formula: 'linesAmount',
  sums: { linesAmount: { measure: 'sum', object: 'shop.line', via: 'order', field: 'amount' } },
  empty: 'blank',
  round: true,
};
const TOTAL: FieldProps = { object: 'shop.order', key: 'total', type: 'money', label: 'Total' };
const modelOf = (c: Calculation) => calculationModel(c, 'shop.order', 'Total', (o) => FIELDS.filter((f) => f.object === o));
const total = (definedBy = 'tenant'): Component[] => [
  comp('field:shop.order.total', 'field', TOTAL, definedBy),
  comp(calculationId('shop.order', 'total'), 'model', modelOf(LINES), definedBy),
];
const metadata = (...more: Component[]): ResolvedMetadata => ({
  version: 3,
  modules: [],
  components: [...base, ...more],
  tenantEntries: [],
});
const works = (c: Calculation) => ({
  problems: [],
  type: 'money',
  field: TOTAL,
  model: { id: calculationId('shop.order', c.field), props: modelOf(c) },
  example: { result: { amount: '900', currency: 'KES' }, used: { linesAmount: { amount: '900', currency: 'KES' } } },
});
let api: FakeApi;

const start = (...more: Component[]): void => {
  api = new FakeApi(metadata(...more));
  const by = { type: 'user', id: 'u1' };
  api.records = [
    {
      id: ORDER,
      object: 'shop.order',
      version: 1,
      createdAt: '',
      updatedAt: '',
      createdBy: by,
      updatedBy: by,
      values: { name: 'Wedding' },
    },
  ];
};
const open = (): void => {
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/w/${WS}/builder/shop.order`] })} />
    </Providers>,
  );
};
const applied = () =>
  api.calls.filter((c) => c.name === 'metadata.apply').map((c) => (c.input as { changeSet: { ops: unknown[] } }).changeSet.ops);

beforeEach(() => {
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('what can be chosen', () => {
  const meta = new WorkspaceMeta(metadata(...total()));

  it('offers fields a formula can use, and records that link here', () => {
    expect(fieldChoices(meta, 'shop.order', 'total').map((c) => c.label)).toEqual(['Name', 'Deposit']);
    expect(linkedChoices(meta, 'shop.order').map((c) => [c.label, c.via])).toEqual([
      ['Lines', 'order'],
      ['Payments', 'order'],
    ]);
  });

  it('names new fields and sums so that nothing clashes', () => {
    expect(freeKey(meta, 'shop.order', 'Total')).toBe('total2');
    expect(freeKey(meta, 'shop.order', '')).toBe('result');
    const paid = {
      measure: 'sum',
      object: 'shop.payment',
      via: 'order',
      field: 'paid',
      only: { field: 'status', values: ['done'] },
    } as const;
    expect(sumName(meta, 'shop.order', paid, ['paymentsPaid'])).toBe('paymentsPaid2');
    expect(sumLabel(meta, paid)).toBe('Payments: Paid, added up, only Settled');
  });

  it('opens only calculations made here', () => {
    const f = meta.field('shop.order', 'total');
    expect(f && calculationOf(meta, f)?.calculation).toEqual(LINES);
    const shipped = new WorkspaceMeta(metadata(...total('module:shop')));
    const theirs = shipped.field('shop.order', 'total');
    expect(theirs && calculationOf(shipped, theirs)).toBeUndefined();
  });
});

const newCalculatedField = async (): Promise<void> => {
  fireEvent.pointerDown(await screen.findByRole('button', { name: 'More ways to add a field' }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole('menuitem', { name: 'New calculated field' }));
};

describe('writing a calculation', () => {
  it('adds up linked records, shows the result, and saves the field with its model', async () => {
    start();
    api.calculations = { linesAmount: works(LINES) };
    open();
    await newCalculatedField();
    const sheet = await screen.findByRole('dialog', { name: 'New calculated field' });
    const add = within(sheet).getByRole('button', { name: 'Add field' });
    expect(add).toHaveProperty('disabled', true);
    fireEvent.change(within(sheet).getByLabelText('Label'), { target: { value: 'Total' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add a sum or count' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add to the formula' }));
    expect(within(sheet).getByLabelText('Formula')).toHaveProperty('value', 'linesAmount');
    await waitFor(() => {
      expect(add).toHaveProperty('disabled', false);
    });
    // The formula with its real values, and the result under the field's own name.
    const example = within(sheet).getByRole('region', { name: 'Example' });
    expect(within(example).getByText('Total').nextElementSibling?.textContent).toMatch(/^KES\s900\.00$/);
    expect(within(example).getAllByText('KES 900.00')).toHaveLength(3);
    fireEvent.click(add);
    await waitFor(() => {
      expect(applied()).toEqual([
        [
          { op: 'upsertEntry', entry: expect.objectContaining({ id: 'field:shop.order.total', type: 'field' }) as unknown },
          { op: 'upsertEntry', entry: expect.objectContaining({ id: 'model:custom.shop_order_total', type: 'model' }) as unknown },
        ],
      ]);
    });
  });

  it('says what is wrong, and puts it right with a click', async () => {
    start();
    api.calculations = {
      'depost * 2': { problems: [{ message: 'There is no field called “depost”', start: 0, end: 6, instead: 'deposit' }] },
      'deposit * 2': works({ ...LINES, formula: 'deposit * 2', sums: {} }),
    };
    open();
    await newCalculatedField();
    const formula = await screen.findByLabelText('Formula');
    fireEvent.change(formula, { target: { value: 'depost * 2' } });
    await screen.findByText('There is no field called “depost”');
    fireEvent.click(await screen.findByRole('button', { name: 'Use deposit' }));
    expect(formula).toHaveProperty('value', 'deposit * 2');
    await waitFor(() => {
      expect(screen.queryByText('There is no field called “depost”')).toBeNull();
    });
  });
});

describe('a calculated field', () => {
  it('opens in the editor, and goes together with its model', async () => {
    start(...total());
    api.calculations = { linesAmount: works(LINES) };
    open();
    const row = await screen.findByText('Total');
    expect(screen.getByText('Calculated')).toBeTruthy();
    fireEvent.click(row);
    const sheet = await screen.findByRole('dialog', { name: 'Calculated field: Total' });
    expect(within(sheet).getByRole('button', { name: 'Insert linesAmount' })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete field' }));
    await waitFor(() => {
      expect(applied()).toEqual([
        [
          { op: 'removeEntry', id: 'model:custom.shop_order_total' },
          { op: 'removeEntry', id: 'field:shop.order.total' },
        ],
      ]);
    });
  });

  it('shows how far the existing records are, and why some have no value', async () => {
    start(...total());
    api.recalculating = [{ object: 'shop.order', done: 1200, total: 5000, running: true, failed: 2, error: 'This record divides by zero' }];
    open();
    expect(await screen.findByText('Working out the existing orders: 1,200 of 5,000')).toBeTruthy();
    expect(screen.getByText(/2 orders could not be worked out and kept the old value: This record divides by zero/)).toBeTruthy();
  });
});
