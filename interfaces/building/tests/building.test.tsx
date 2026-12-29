import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Building } from '../src/building';

type Props = ComponentProps<typeof Building>;
const props: Props = {
  rows: [
    { id: 'a', name: 'A1', level: 0, price: 14000, size: 1, free: true },
    { id: 'b', name: 'B1', level: 1, price: 30000, size: 2, free: true },
    { id: 'c', name: 'B2', level: 1, price: 20000, size: 1, free: false },
  ],
  options: { drawn: 'flats', sizeWord: 'bedroom', per: 'a month', ask: 'Book a viewing', budget: true },
  fitted: () => true,
  choices: () => [],
  client: 'Kilele Court',
  money: (n) => `KES ${String(n)}`,
  today: '2026-12-31',
  send: () => Promise.resolve(),
};

beforeAll(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  Element.prototype.scrollIntoView = () => undefined;
});
afterEach(cleanup);

describe('Building', () => {
  it('counts what is free within the budget', () => {
    render(<Building {...props} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('2 free at Kilele Court');
    fireEvent.change(screen.getByRole('slider'), { target: { value: '15000' } });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('1 free at Kilele Court');
    expect(screen.getByRole('button', { name: 'B1, over budget' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'B2, taken' })).toBeTruthy();
  });

  it('sends the place picked, over the end of a year', async () => {
    const send = vi.fn(() => Promise.resolve());
    render(<Building {...props} send={send} />);
    fireEvent.click(screen.getByRole('button', { name: 'B1, free' }));
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: ' Amina ' } });
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '0712' } });
    fireEvent.click(screen.getByRole('button', { name: 'Book a viewing' }));
    expect(send).toHaveBeenCalledWith({ place: 'b', person: 'Amina', phone: '0712', day: '2027-01-01' });
    expect((await screen.findByRole('status')).textContent).toMatch(/is requested/);
  });

  it('says why a booking was not saved, and keeps what was typed', async () => {
    render(<Building {...props} send={() => Promise.reject(new Error('You may not add viewings'))} />);
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Amina' } });
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '0712' } });
    fireEvent.click(screen.getByRole('button', { name: 'Book a viewing' }));
    expect((await screen.findByRole('alert')).textContent).toBe('You may not add viewings');
    expect(screen.getByLabelText<HTMLInputElement>('Your name').value).toBe('Amina');
  });
});
