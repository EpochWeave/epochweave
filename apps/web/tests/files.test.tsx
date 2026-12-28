/** File and picture fields: in a form, on a record's page and in a list. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import type { Component } from '../src/shared/metadata/metadata';
import { FakeApi } from './fake-api';
import { FakeStorage } from './fake-storage';

const WS = '0190f5a2-0000-7000-8000-000000000001';
const DEAL = '0190f5a2-0000-7000-8000-0000000000a1';
const field = (key: string, type: string, label: string, more = {}): Component => ({
  id: `field:crm.deal.${key}`,
  type: 'field',
  props: { object: 'crm.deal', key, type, label, ...more },
  ownership: {},
  definedBy: 'module:crm',
  propSources: {},
});
const PHOTO = { id: 'tent.jpg', name: 'tent.jpg', type: 'image/jpeg', size: 2048 };
let api: FakeApi;
let storage: FakeStorage;

function open(path: string): void {
  render(
    <Providers fetchImpl={api.fetch}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/w/${WS}/${path}`] })} />
    </Providers>,
  );
}
const deal = (values: Record<string, unknown>): void => {
  const by = { type: 'user', id: 'u1' };
  api.records = [
    {
      id: DEAL,
      object: 'crm.deal',
      version: 1,
      createdAt: '',
      updatedAt: '',
      createdBy: by,
      updatedBy: by,
      values: { name: 'Acme', ...values },
    },
  ];
};
const pick = (label: string, ...names: string[]): void => {
  const files = names.map((n) => new File(['bytes'], n));
  fireEvent.change(screen.getByLabelText(label, { selector: 'input' }), { target: { files } });
};
const sentTo = (name: string) => api.calls.filter((c) => c.name === name).map((c) => c.input);

beforeEach(() => {
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
  api = new FakeApi({
    version: 1,
    modules: [],
    components: [
      {
        ...field('x', 'text', 'X'),
        id: 'object:crm.deal',
        type: 'object',
        props: { key: 'crm.deal', labelSingular: 'Deal', labelPlural: 'Deals', titleField: 'name' },
      },
      field('name', 'text', 'Name', { required: true }),
      field('photos', 'image', 'Photos', { maxFiles: 2 }),
      field('papers', 'file', 'Papers'),
    ],
    tenantEntries: [],
  });
  storage = new FakeStorage();
  storage.install();
  URL.createObjectURL = () => 'blob:local';
  URL.revokeObjectURL = () => undefined;
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe('a new record', () => {
  it('is saved with the photos that were sent before it, and offers the camera', async () => {
    open('o/crm.deal');
    fireEvent.click(await screen.findByRole('button', { name: /New deal/i }));
    fireEvent.change(await screen.findByLabelText(/^Name/), { target: { value: 'Tent' } });
    expect(screen.getByLabelText('Photo for Photos', { selector: 'input' }).getAttribute('capture')).toBe('environment');
    expect(screen.getByLabelText('Choose files for Photos', { selector: 'input' }).getAttribute('accept')).toBe(
      'image/jpeg,image/png,image/webp',
    );
    pick('Choose files for Photos', 'tent.jpg', 'pole.jpg', 'one too many.jpg');
    expect(await screen.findByRole('button', { name: 'Remove pole.jpg' })).toBeTruthy();
    expect(screen.getByText('This field is full. Remove a file to add another.')).toBeTruthy();
    expect(storage.sent.map((s) => s.url)).toEqual(['https://storage.test/tent.jpg', 'https://storage.test/pole.jpg']);
    fireEvent.click(screen.getByRole('button', { name: /^Create/ }));
    await waitFor(() => {
      expect(sentTo('records.create')[0]?.['values']).toMatchObject({ name: 'Tent', photos: [{ id: 'tent.jpg' }, { id: 'pole.jpg' }] });
    });
  });

  it('waits for a file that did not arrive, which can be sent again', async () => {
    api.uploadRefusal = 'note.pdf cannot be added';
    open('o/crm.deal');
    fireEvent.click(await screen.findByRole('button', { name: /New deal/i }));
    fireEvent.change(await screen.findByLabelText(/^Name/), { target: { value: 'Tent' } });
    pick('Choose files for Papers', 'note.pdf');
    expect(await screen.findByText('note.pdf cannot be added')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Create/ }));
    expect(await screen.findByText(/Wait until every file has arrived/)).toBeTruthy();
    expect(sentTo('records.create')).toHaveLength(0);
    api.uploadRefusal = undefined;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Remove note.pdf' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Create/ }));
    await waitFor(() => {
      expect(sentTo('records.create')).toHaveLength(1);
    });
  });
});

describe('a record that is there', () => {
  it('saves each photo as it arrives, in turn, and opens what is ready', async () => {
    deal({ papers: [{ id: 'p1', name: 'note.pdf', type: 'application/pdf', size: 300_000 }] });
    api.fileLinks = { p1: { state: 'ready', download: 'https://storage.test/note' } };
    open(`o/crm.deal/${DEAL}`);
    const papers = await screen.findByRole('group', { name: 'Papers' });
    await waitFor(() => {
      expect(
        within(papers)
          .getByRole('link', { name: /note\.pdf ?293 KB/ })
          .getAttribute('href'),
      ).toBe('https://storage.test/note');
    });
    pick('Choose files for Photos', 'tent.jpg', 'pole.jpg');
    await waitFor(() => {
      expect(sentTo('records.update').map((u) => [u['version'], u['values']])).toEqual([
        [1, { photos: [{ id: 'tent.jpg' }] }],
        [2, { photos: [{ id: 'tent.jpg' }, { id: 'pole.jpg' }] }],
      ]);
    });
    expect(sentTo('files.start')[0]).toEqual({ object: 'crm.deal', field: 'photos', record: DEAL, name: 'tent.jpg', size: 5 });
    fireEvent.click(await screen.findByRole('button', { name: 'Remove note.pdf' }));
    await waitFor(() => {
      expect(sentTo('records.update').at(-1)).toMatchObject({ version: 3, values: { papers: null } });
    });
  });

  it('shows a photo whose links were asked for just before it was saved', async () => {
    deal({});
    // The first answer is from before the save and arrives after it.
    let saved: (() => void) | undefined;
    const isSaved = new Promise<void>((r) => (saved = r));
    let asked = 0;
    const slow = async (path: string, init: RequestInit): Promise<Response> => {
      const answer = await api.fetch(path, init);
      if (path.endsWith('/records.update')) {
        await new Promise((r) => setTimeout(r, 30));
        setTimeout(() => saved?.(), 20);
      }
      if (!path.endsWith('/files.links')) return answer;
      asked += 1;
      if (asked === 1) {
        await isSaved;
        return answer;
      }
      return Response.json({
        result: { files: { [PHOTO.id]: { state: 'ready', download: 'https://storage.test/o' } } },
      });
    };
    render(
      <Providers fetchImpl={slow}>
        <RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/w/${WS}/o/crm.deal/${DEAL}`] })} />
      </Providers>,
    );
    await screen.findByLabelText('Choose files for Photos', { selector: 'input' });
    pick('Choose files for Photos', 'tent.jpg');
    expect(await screen.findByRole('link', { name: /^tent\.jpg/ })).toBeTruthy();
  });

  it('says when a picture is not ready or cannot be read, and offers no change without the right', async () => {
    deal({ photos: [PHOTO, { ...PHOTO, id: 'x', name: 'half.jpg' }] });
    api.recordRights = { update: false, delete: false };
    api.fileLinks = { [PHOTO.id]: { state: 'processing' }, x: { state: 'failed' } };
    open(`o/crm.deal/${DEAL}`);
    const photos = await screen.findByRole('group', { name: 'Photos' });
    expect(await within(photos).findByText('Being prepared…')).toBeTruthy();
    expect(within(photos).getByText(/cannot be read/)).toBeTruthy();
    expect(within(photos).queryByRole('button')).toBeNull();
  });
});

it('a list shows small pictures, and names files', async () => {
  deal({ photos: [PHOTO] });
  api.fileLinks = {
    [PHOTO.id]: {
      state: 'ready',
      preview: 'https://storage.test/small',
      view: 'https://storage.test/v',
      download: 'https://storage.test/d',
    },
  };
  open('o/crm.deal');
  const grid = await screen.findByRole('grid', { name: 'Deals' });
  await waitFor(() => {
    expect(grid.querySelector('img')?.getAttribute('src')).toBe('https://storage.test/small');
  });
  expect(sentTo('files.links')[0]).toEqual({ object: 'crm.deal', records: [DEAL] });
});
