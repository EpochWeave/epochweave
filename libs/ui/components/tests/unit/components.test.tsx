import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ActionGroup,
  Button,
  DropdownMenuItem,
  CommandMenu,
  FormField,
  Input,
  LedgerTable,
  StatusThread,
  UiProvider,
  notify,
  type CommandMenuItem,
  OptionSelect,
} from '../../src/index';

afterEach(cleanup);

describe('Button', () => {
  it('can style a link', () => {
    render(
      <Button asChild>
        <a href="/x">Open</a>
      </Button>,
    );
    expect(screen.getByRole('link', { name: 'Open' }).className).toContain('bg-primary');
  });
});

describe('ActionGroup', () => {
  it('is the main action with the rest in the menu beside it', async () => {
    const go = vi.fn();
    const drop = vi.fn();
    render(
      <ActionGroup
        label="Order"
        main={{ label: 'Start washing', onSelect: go }}
        menu={<DropdownMenuItem onSelect={drop}>Delete order</DropdownMenuItem>}
      />,
    );
    expect(screen.getByRole('group', { name: 'Order' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start washing' }));
    expect(go).toHaveBeenCalledOnce();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions' }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete order' }));
    expect(drop).toHaveBeenCalledOnce();
  });

  it('names its menu when nothing stands beside it, can lead to a page, and is not there when empty', () => {
    render(<ActionGroup label="Order" menu={<DropdownMenuItem>Delete order</DropdownMenuItem>} />);
    expect(screen.getByRole('button', { name: 'Actions' })).toBeTruthy();
    cleanup();
    render(<ActionGroup label="Order" main={{ label: 'Open records', link: <a href="/orders" /> }} />);
    expect(screen.getByRole('link', { name: 'Open records' }).getAttribute('href')).toBe('/orders');
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    render(<ActionGroup label="Order" />);
    expect(screen.queryByRole('group')).toBeNull();
  });
});

describe('Field', () => {
  it('links label, hint and error to the control', () => {
    render(
      <FormField label="Email" hint="Work address" error="Enter an email address" required>
        {(p) => <Input {...p} />}
      </FormField>,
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
  it('filters as you type, including keywords, and runs the chosen command with the keyboard', async () => {
    const run = vi.fn();
    const onOpenChange = vi.fn();
    const commands: CommandMenuItem[] = [
      { id: 'go-accounts', label: 'Accounts', group: 'Go to', run },
      { id: 'go-settings', label: 'Settings', group: 'Go to', keywords: ['preferences'], run },
      { id: 'new-account', label: 'New account', group: 'Create', run },
    ];
    render(<CommandMenu open onOpenChange={onOpenChange} commands={commands} />);
    const box = screen.getByRole('combobox', { name: 'Find a page or an action' });
    fireEvent.change(box, { target: { value: 'prefer' } });
    expect(await screen.findAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option').textContent).toBe('Settings');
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

describe('while data is on its way', () => {
  it('a table keeps its column names over placeholder rows, and does not say it is empty', () => {
    const { container, rerender } = render(
      <LedgerTable
        caption="Runs"
        rows={[]}
        rowKey={String}
        columns={[{ key: 'a', label: 'Result', render: String }]}
        loading
        empty="No runs."
      />,
    );
    expect(screen.getByRole('columnheader', { name: 'Result' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Loading');
    expect(container.querySelectorAll('[data-slot=skeleton]').length).toBeGreaterThan(0);
    expect(screen.queryByText('No runs.')).toBeNull();
    rerender(
      <LedgerTable caption="Runs" rows={[]} rowKey={String} columns={[{ key: 'a', label: 'Result', render: String }]} empty="No runs." />,
    );
    expect(screen.getByText('No runs.')).toBeTruthy();
    expect(container.querySelectorAll('[data-slot=skeleton]')).toHaveLength(0);
  });

  it('a select waits for its choices', () => {
    render(<OptionSelect aria-label="Role" value={undefined} options={[]} onValueChange={vi.fn()} placeholder="Choose" loading />);
    expect(screen.getByRole<HTMLButtonElement>('combobox', { name: 'Role' }).disabled).toBe(true);
    expect(screen.queryByText('Choose')).toBeNull();
  });
});

describe('notifications', () => {
  it('announce politely without taking focus', async () => {
    render(
      <UiProvider>
        <Button
          onClick={() => {
            notify({ tone: 'settled', message: 'Saved' });
          }}
        >
          Save
        </Button>
      </UiProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved')).toBeTruthy();
    expect(screen.getByText('Saved').closest('li')?.contains(document.activeElement)).toBe(false);
  });
});
