import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Button,
  CommandMenu,
  Field,
  Input,
  LedgerTable,
  StatusThread,
  ToastProvider,
  filterCommands,
  useToast,
  type Command,
} from '../../src/index';

afterEach(cleanup);

describe('Button', () => {
  it('is a plain button by default so it never submits a form by accident', () => {
    render(<Button>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('type', 'button');
  });

  it('can style a link', () => {
    render(
      <Button asChild>
        <a href="/x">Open</a>
      </Button>,
    );
    expect(screen.getByRole('link', { name: 'Open' }).className).toContain('rounded-control');
  });
});

describe('Field', () => {
  it('links label, hint and error to the control', () => {
    render(
      <Field label="Email" hint="Work address" error="Enter an email address" required>
        {(p) => <Input {...p} />}
      </Field>,
    );
    const input = screen.getByLabelText(/Email/);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.hasAttribute('required')).toBe(true);
    const described = (input.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent);
    expect(described).toEqual(['Work address', 'Enter an email address']);
    expect(screen.getByRole('alert').textContent).toBe('Enter an email address');
  });
});

interface Row {
  id: string;
  name: string;
  total: string;
}
const rows: Row[] = [
  { id: 'a', name: 'Acme', total: '10.00' },
  { id: 'b', name: 'Birch', total: '2.50' },
];
const columns = [
  { key: 'name', label: 'Name', sortable: true, render: (r: Row) => r.name },
  { key: 'total', label: 'Total', align: 'end' as const, render: (r: Row) => r.total },
];

describe('LedgerTable', () => {
  it('sorts by a column and announces the order', () => {
    const onSort = vi.fn();
    const { rerender } = render(
      <LedgerTable caption="Accounts" columns={columns} rows={rows} rowKey={(r) => r.id} onSortChange={onSort} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    expect(onSort).toHaveBeenCalledWith({ key: 'name', direction: 'asc' });
    rerender(
      <LedgerTable
        caption="Accounts"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        sort={{ key: 'name', direction: 'asc' }}
        onSortChange={onSort}
      />,
    );
    expect(screen.getByRole('columnheader', { name: /Name/ }).getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    expect(onSort).toHaveBeenLastCalledWith({ key: 'name', direction: 'desc' });
  });

  it('opens a row from a keyboard-reachable button', () => {
    const onOpen = vi.fn();
    render(<LedgerTable caption="Accounts" columns={columns} rows={rows} rowKey={(r) => r.id} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: 'Birch' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(rows[1]);
  });

  it('says when there is nothing to show', () => {
    render(<LedgerTable caption="Accounts" columns={columns} rows={[]} rowKey={(r) => r.id} empty="No accounts yet." />);
    expect(screen.getByText('No accounts yet.')).toBeTruthy();
  });
});

describe('CommandMenu', () => {
  const run = vi.fn();
  const commands: Command[] = [
    { id: 'go-accounts', label: 'Accounts', group: 'Go to', run },
    { id: 'go-settings', label: 'Settings', group: 'Go to', keywords: ['preferences'], run },
    { id: 'new-account', label: 'New account', group: 'Create', run },
  ];

  it('filters by every typed word, including keywords', () => {
    expect(filterCommands(commands, 'prefer').map((c) => c.id)).toEqual(['go-settings']);
    expect(filterCommands(commands, 'new acc').map((c) => c.id)).toEqual(['new-account']);
    expect(filterCommands(commands, '')).toHaveLength(3);
  });

  it('runs the chosen command with the keyboard and closes', () => {
    const onOpenChange = vi.fn();
    render(<CommandMenu open onOpenChange={onOpenChange} commands={commands} />);
    const box = screen.getByRole('combobox');
    fireEvent.change(box, { target: { value: 'acc' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Accounts', 'New account']);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { selected: true }).textContent).toBe('New account');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('StatusThread', () => {
  const states = [
    { key: 'draft', label: 'Draft' },
    { key: 'sent', label: 'Sent' },
    { key: 'paid', label: 'Paid', final: true },
  ];

  it('marks the current knot and explains blocked moves in words', () => {
    const onMove = vi.fn();
    render(
      <StatusThread
        states={states}
        current="draft"
        moves={[
          { event: 'send', label: 'Send', to: 'sent', allowed: true, reasons: [] },
          { event: 'pay', to: 'paid', allowed: false, reasons: ['Needs an amount'] },
        ]}
        onMove={onMove}
      />,
    );
    expect(screen.getByText('Draft').closest('li')?.getAttribute('aria-current')).toBe('step');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onMove).toHaveBeenCalledWith('send');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Move to Paid' }).disabled).toBe(true);
    expect(screen.getByText('Needs an amount')).toBeTruthy();
  });

  it('says when a status is final', () => {
    render(<StatusThread states={states} current="paid" moves={[]} onMove={vi.fn()} />);
    expect(screen.getByText('This is a final status.')).toBeTruthy();
  });
});

describe('Toast', () => {
  function Notify(): React.ReactElement {
    const toast = useToast();
    return (
      <Button
        onClick={() => {
          toast({ tone: 'settled', message: 'Saved' });
        }}
      >
        Save
      </Button>
    );
  }

  it('announces politely and leaves on its own', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Notify />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const region = screen.getByRole('region', { name: 'Notifications' });
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.textContent).toContain('Saved');
    act(() => {
      vi.advanceTimersByTime(6001);
    });
    expect(region.textContent).not.toContain('Saved');
    vi.useRealTimers();
  });
});
