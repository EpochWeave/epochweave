/** Documents: downloading one from a record, and writing a layout in the Builder. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import { suggestDocument } from '../src/shared/metadata/documents';
import { WorkspaceMeta, type Component, type ResolvedMetadata } from '../src/shared/metadata/metadata';
import { FakeApi } from './fake-api';

const WS = '0190f5a2-0000-7000-8000-000000000001';
const DEAL = '0190f5a2-0000-7000-8000-0000000000a1';
const comp = (id: string, type: Component['type'], props: Record<string, unknown>): Component => ({
  id,
  type,
  props,
  ownership: {},
  definedBy: 'tenant',
  propSources: {},
});
const object = (key: string, one: string, many: string): Component =>
  comp(`object:crm.${key}`, 'object', { key: `crm.${key}`, labelSingular: one, labelPlural: many });
const field = (of: string, key: string, type: string, label: string, more = {}): Component =>
  comp(`field:crm.${of}.${key}`, 'field', { object: `crm.${of}`, key, type, label, ...more });
const layout = (key: string, name: string, more = {}): Component =>
  comp(`document:custom.${key}`, 'document', { name, object: 'crm.deal', totals: [{ field: 'total' }], ...more });
const metadata = (...more: Component[]): ResolvedMetadata => ({
  version: 7,
  modules: [],
  components: [
    object('deal', 'Deal', 'Deals'),
    field('deal', 'name', 'text', 'Name'),
    field('deal', 'buyer', 'relation', 'Buyer', { target: 'crm.person' }),
    field('deal', 'due', 'date', 'Due'),
    field('deal', 'total', 'money', 'Total'),
    field('deal', 'status', 'status', 'Stage'),
    comp('flow:crm.deal', 'flow', {
      object: 'crm.deal',
      field: 'status',
      name: 'Stages',
      initial: 'open',
      states: { open: { label: 'Open' }, won: { label: 'Won', type: 'final' } },
    }),
    object('person', 'Person', 'People'),
    field('person', 'name', 'text', 'Name'),
    field('person', 'phone', 'phone', 'Phone'),
    object('line', 'Line', 'Lines'),
    field('line', 'deal', 'relation', 'Deal', { target: 'crm.deal', parent: true }),
    field('line', 'item', 'text', 'Item'),
    field('line', 'amount', 'money', 'Amount'),
    ...more,
  ],
  tenantEntries: [],
});
let api: FakeApi;
let saved: string[];

function open(path: string): void {
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/w/${WS}/${path}`] })} />
    </Providers>,
  );
}
const start = (...more: Component[]): void => {
  api = new FakeApi(metadata(...more));
  const by = { type: 'user', id: 'u1' };
  const values = { name: 'Acme', status: 'open' };
  api.records = [{ id: DEAL, object: 'crm.deal', version: 1, createdAt: '', updatedAt: '', createdBy: by, updatedBy: by, values }];
};
const sentTo = (name: string) => api.calls.filter((c) => c.name === name).map((c) => c.input);

beforeEach(() => {
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
  saved = [];
  URL.createObjectURL = () => 'blob:pdf';
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (this.download !== '') saved.push(this.download);
  });
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('on a record', () => {
  it('one document is a button that saves the PDF; a refusal says why', async () => {
    start(layout('quote', 'Quote'), layout('receipt', 'Receipt', { stages: ['won'] }));
    open(`o/crm.deal/${DEAL}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Quote PDF' }));
    await waitFor(() => {
      expect(saved).toEqual(['Quote Q-1.pdf']);
    });
    expect(sentTo('documents.render')).toEqual([{ document: 'document:custom.quote', id: DEAL }]);
    api.documentRefusal = 'This document names a person you may not read';
    fireEvent.click(screen.getByRole('button', { name: 'Quote PDF' }));
    expect(await screen.findByText('This document names a person you may not read')).toBeTruthy();
    expect(saved).toHaveLength(1);
  });

  it('several are a menu, and none is no button', async () => {
    start(layout('quote', 'Quote'), layout('note', 'Delivery note'));
    open(`o/crm.deal/${DEAL}`);
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Documents' }), { button: 0, ctrlKey: false });
    expect((await screen.findAllByRole('menuitem')).map((m) => m.textContent)).toEqual(['Delivery note PDF', 'Quote PDF']);
    cleanup();
    start();
    open(`o/crm.deal/${DEAL}`);
    await screen.findByRole('group', { name: 'Actions' });
    expect(screen.queryByRole('button', { name: /PDF|Documents/ })).toBeNull();
  });
});

describe('in the Builder', () => {
  it('prints several kinds of lines, and what links to the record, each under its heading', async () => {
    start(
      object('part', 'Part', 'Parts'),
      field('part', 'deal', 'relation', 'Deal', { target: 'crm.deal', parent: true }),
      field('part', 'code', 'text', 'Code'),
      field('part', 'price', 'money', 'Price'),
      object('payment', 'Payment', 'Payments'),
      field('payment', 'deal', 'relation', 'Deal', { target: 'crm.deal' }),
      field('payment', 'paid', 'money', 'Paid'),
    );
    open('builder/crm.deal');
    fireEvent.click(await screen.findByRole('button', { name: 'New document' }));
    const form = within(await screen.findByRole('dialog', { name: 'New document' }));
    // Every kind of line with a price is there from the start.
    fireEvent.change(form.getByLabelText('Heading of table 2'), { target: { value: 'Parts used' } });
    fireEvent.click(form.getByRole('combobox', { name: 'Add a table' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Payments' }));
    fireEvent.click(form.getByRole('button', { name: 'Remove table 1' }));
    fireEvent.click(form.getByRole('button', { name: 'Add document' }));
    await waitFor(() => {
      expect(JSON.stringify(sentTo('metadata.apply')[0])).toContain(
        JSON.stringify({
          object: 'crm.part',
          via: 'deal',
          columns: [{ field: 'code' }, { field: 'price' }],
          heading: 'Parts used',
        }),
      );
    });
    expect(sentTo('metadata.apply')[0]).toMatchObject({
      changeSet: {
        ops: [
          { entry: { props: { lines: { object: 'crm.part' }, moreLines: [{ object: 'crm.payment', columns: [{ field: 'paid' }] }] } } },
        ],
      },
    });
  });

  it('starts from a layout made of the object’s fields, tries it on a record, and adds it', async () => {
    start();
    expect(suggestDocument(new WorkspaceMeta(metadata()), 'crm.deal')).toEqual({
      name: 'Deal',
      object: 'crm.deal',
      party: { field: 'buyer', fields: ['phone'] },
      fields: [{ field: 'due' }],
      lines: { object: 'crm.line', via: 'deal', columns: [{ field: 'item' }, { field: 'amount' }] },
      totals: [{ field: 'total' }],
    });
    // What some role does not see is not put on paper unasked.
    expect(suggestDocument(new WorkspaceMeta(metadata()), 'crm.deal', new Set(['crm.deal.total', 'crm.line.amount']))).toMatchObject({
      lines: { columns: [{ field: 'item' }] },
      totals: [],
    });
    open('builder/crm.deal');
    fireEvent.click(await screen.findByRole('button', { name: 'New document' }));
    const form = within(await screen.findByRole('dialog', { name: 'New document' }));
    fireEvent.change(form.getByLabelText('Name'), { target: { value: 'Quote' } });
    fireEvent.click(form.getByLabelText('Won'));
    fireEvent.change(form.getByLabelText('Printed label of Item'), { target: { value: 'Description' } });
    fireEvent.click(form.getByRole('button', { name: 'Move Amount up' }));
    fireEvent.change(form.getByLabelText('Lines to sign'), { target: { value: 'Received by\n' } });
    const wanted = {
      name: 'Quote',
      object: 'crm.deal',
      stages: ['won'],
      party: { field: 'buyer', fields: ['phone'] },
      fields: [{ field: 'due' }],
      lines: { object: 'crm.line', via: 'deal', columns: [{ field: 'amount' }, { field: 'item', label: 'Description' }] },
      totals: [{ field: 'total' }],
      notes: [],
      signatures: ['Received by'],
    };
    // The page beside the form follows it, and marks the part being edited.
    api.documentPage = { ...api.documentPage, totals: [{ label: 'Total', value: 'KES 900.00' }] };
    await waitFor(() => {
      expect(sentTo('documents.page').at(-1)).toEqual({ layout: wanted, id: DEAL });
    });
    const page = await form.findByRole('article', { name: 'Quote Q-1' });
    fireEvent.focus(form.getByRole('group', { name: 'Totals' }));
    expect((await within(page).findByText('KES 900.00')).closest('[data-active]')).toBeTruthy();
    fireEvent.click(form.getByRole('button', { name: 'PDF' }));
    await waitFor(() => {
      expect(sentTo('documents.preview')).toEqual([{ layout: wanted, id: DEAL }]);
    });
    fireEvent.click(form.getByRole('button', { name: 'Add document' }));
    await waitFor(() => {
      expect(sentTo('metadata.apply')[0]).toEqual({
        expectedVersion: 7,
        changeSet: {
          title: 'Add document Quote',
          source: 'user',
          ops: [{ op: 'upsertEntry', entry: { op: 'define', id: 'document:custom.crm_deal_quote', type: 'document', props: wanted } }],
        },
      });
    });
  });
});
