import { orderTotals } from '@ew/shared/contracts';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Pos, type Props } from '../src/pos';

const row = (id: string, name: string, price: number, stock: number, group: string): Props['rows'][number] => ({
  id,
  cells: { name, price, stock, group, code: `C-${id}`, photos: undefined },
  extra: {},
  labels: [],
  facts: {},
});
const props: Props = {
  rows: [row('1', 'Croissant', 220, 3, 'Pastries'), row('2', 'Sourdough', 480, 0, 'Bread')],
  options: {
    layout: 'names',
    side: 'right',
    groups: true,
    button: 'Take payment',
    customers: 'Eat in, Take away',
    pays: 'M-Pesa, Cash',
  },
  words: (k) => (k === 'pays' ? ['M-Pesa', 'Cash'] : ['Eat in', 'Take away']),
  fitted: () => true,
  choices: () => ['Pastries', 'Bread'],
  names: {},
  extra: [],
  noun: { one: 'Product', many: 'Products' },
  taken: [],
  client: 'Bakery',
  money: (n) => `KES ${String(n)}`,
  today: '2026-12-30',
  stops: (r, quantity) => ((r.cells.stock ?? 0) < quantity ? 'None left' : undefined),
  addUp: (lines) =>
    orderTotals(
      lines.map((l) => ({ id: l.row.id, name: l.row.cells.name ?? '', price: l.row.cells.price ?? 0, quantity: l.quantity, facts: {} })),
      [],
      {},
    ),
  send: () => Promise.resolve(),
};
const press = (name: string | RegExp): void => {
  fireEvent.click(screen.getByRole('button', { name }));
};
const order = () => within(screen.getByRole('complementary', { name: 'Order' }));
afterEach(cleanup);

describe('Pos', () => {
  it('puts items in the order until a rule stops them', () => {
    render(<Pos {...props} />);
    for (let i = 0; i < 4; i++) press(/Croissant.*(left)/);
    expect(order().getByRole('alert').textContent).toBe('Croissant: None left');
    expect(order().getAllByText('KES 660')).toHaveLength(2);
    press('Remove Croissant');
    expect(order().getByText('Press an item to start.')).toBeTruthy();
  });

  it('adds what a scanner types', () => {
    render(<Pos {...props} />);
    const find = screen.getByLabelText<HTMLInputElement>('Find an item');
    fireEvent.change(find, { target: { value: 'c-1' } });
    fireEvent.keyDown(find, { key: 'Enter' });
    expect(order().getByText('Croissant')).toBeTruthy();
    expect(find.value).toBe('');
  });

  it('takes cash only once enough is given, says the change, and starts again', async () => {
    const send = vi.fn(() => Promise.resolve());
    render(<Pos {...props} send={send} />);
    press(/Croissant.*(left)/);
    press('Take payment');
    fireEvent.click(screen.getByRole('radio', { name: 'Cash' }));
    const finish = screen.getByRole<HTMLButtonElement>('button', { name: 'Finish' });
    expect(finish.disabled).toBe(true);
    for (const k of ['5', '00']) press(k);
    fireEvent.click(finish);
    expect((await screen.findByRole('status')).textContent).toContain('Give KES 280 change');
    expect(send).toHaveBeenCalledExactlyOnceWith({ customer: 'Eat in', paid: 'Cash' }, [{ row: props.rows[0], quantity: 1 }]);
    press('Next customer');
    expect(order().getByText('Press an item to start.')).toBeTruthy();
  });

  it('keeps the order when the sale was not saved', async () => {
    render(<Pos {...props} send={() => Promise.reject(new Error('A price changed'))} />);
    press(/Croissant.*(left)/);
    press('Take payment');
    press('Finish');
    expect((await screen.findByRole('alert')).textContent).toBe('A price changed');
  });
});
