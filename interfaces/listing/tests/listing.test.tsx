import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Listing, type Props } from '../src/listing';

const row = (id: string, title: string, price: number, size: number, place: string): Props['rows'][number] => ({
  id,
  cells: { title, price, size, place, photos: undefined },
  extra: { parking: 'None' },
  labels: id === 'b' ? ['Good price'] : [],
  facts: {},
});
const props: Props = {
  rows: [row('a', 'Acacia', 85000, 2, 'Kilimani'), row('b', 'Olive', 54000, 1, 'South B'), row('c', 'Mugumo', 145000, 4, 'Kilimani')],
  options: { layout: 'gallery', pictures: true, filters: true, button: 'Book a visit', per: 'a month', times: '9:00, 10:30' },
  words: () => ['9:00', '10:30'],
  fitted: () => true,
  choices: () => [],
  names: { size: 'Bedrooms', place: 'Estate' },
  extra: [{ key: 'parking', label: 'Parking', number: false }],
  noun: { one: 'House', many: 'Houses' },
  taken: [],
  client: 'Kilele Homes',
  money: (n) => `KES ${String(n)}`,
  today: '2026-12-30',
  stops: () => undefined,
  addUp: () => ({ items: 0, extras: [], total: 0 }),
  send: () => Promise.resolve(),
};
const type = (label: string, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
const heading = (): string | null => screen.getByRole('heading', { level: 1 }).textContent;

beforeAll(() => {
  Element.prototype.scrollTo = () => undefined;
});
afterEach(cleanup);

describe('Listing', () => {
  it('shows the cheapest first, in the client’s own words, and searches', () => {
    render(<Listing {...props} />);
    expect(heading()).toBe('3 houses at Kilele Homes');
    expect(screen.getAllByRole('button', { name: /KES/ }).map((b) => b.textContent)).toEqual([
      expect.stringContaining('Good priceOlive'),
      expect.stringContaining('Acacia'),
      expect.stringContaining('Mugumo'),
    ]);
    expect(screen.getByRole('button', { name: /Olive/ }).textContent).toContain('1 bedroom, Parking: none');
    type('Search', 'kilim');
    expect(heading()).toBe('2 houses at Kilele Homes');
    type('Search', 'nowhere');
    fireEvent.click(screen.getByRole('button', { name: 'Clear the filters' }));
    expect(heading()).toBe('3 houses at Kilele Homes');
  });

  it('books a free time, over the end of a year, and offers no taken one', async () => {
    const send = vi.fn(() => Promise.resolve());
    render(<Listing {...props} send={send} taken={[{ place: 'a', day: '2027-01-01', time: '9:00' }]} />);
    fireEvent.click(screen.getByRole('button', { name: /Acacia/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Fri 1 Jan' }));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '9:00' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '10:30' }));
    type('Name', ' Amina ');
    type('Phone', '0712');
    fireEvent.click(screen.getByRole('button', { name: 'Book a visit, Fri 1 Jan at 10:30' }));
    expect(send).toHaveBeenCalledExactlyOnceWith({ place: 'a', person: 'Amina', phone: '0712', day: '2027-01-01', time: '10:30' });
    expect((await screen.findByRole('status')).textContent).toContain('Fri 1 Jan at 10:30');
  });

  it('says why a booking was not saved, and keeps what was typed', async () => {
    render(<Listing {...props} send={() => Promise.reject(new Error('Someone just took that one.'))} />);
    fireEvent.click(screen.getByRole('button', { name: /Acacia/ }));
    fireEvent.click(screen.getByRole('button', { name: '9:00' }));
    type('Name', 'Amina');
    type('Phone', '0712');
    fireEvent.click(screen.getByRole('button', { name: /^Book a visit,/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('Someone just took that one.');
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Amina');
  });
});
