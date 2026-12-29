/** Interfaces (ADR 0051): matching them to a workspace's fields, and the page that holds one. */
import { INTERFACE_WIRE, interfaceManifestSchema, type InterfaceState } from '@ew/shared/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InterfaceFrame } from '../src/features/interfaces/frame';
import { firstGuess, moveTo, recordFor, rowsFor, sameUse } from '../src/features/interfaces/domain/matching';
import { WorkspaceMeta, type Component } from '../src/shared/metadata/metadata';

const c = (id: string, type: Component['type'], props: Record<string, unknown>): Component => ({
  id,
  type,
  props,
  ownership: {},
  definedBy: 'tenant',
  propSources: {},
});
const object = (key: string, plural: string, fields: Record<string, Record<string, unknown>>): Component[] => [
  c(`object:${key}`, 'object', { key, labelSingular: plural, labelPlural: plural }),
  ...Object.entries(fields).map(([k, p]) => c(`field:${key}.${k}`, 'field', { object: key, key: k, label: k, ...p })),
];
const metaOf = (...components: Component[]): WorkspaceMeta =>
  new WorkspaceMeta({ version: 1, modules: [], components, tenantEntries: [], events: [] });

const manifest = interfaceManifestSchema.parse({
  key: 'acme.places',
  name: 'Places',
  version: '1.0.0',
  summary: 'Places to rent',
  one: 'place',
  needs: {
    name: { label: 'Name', type: 'text', like: ['no', 'tag'] },
    price: { label: 'Price', type: 'money', like: ['rent', 'fee'] },
    free: { label: 'Free', type: 'state', like: ['status', 'rented'], yes: ['vacant'] },
  },
  options: { ask: { label: 'Button', kind: 'words', start: 'Ask' } },
  sends: {
    label: 'A request',
    fields: {
      place: { label: 'The place', type: 'row', like: ['place'] },
      person: { label: 'Who', type: 'text', like: ['visitor', 'customer'] },
    },
  },
});
const flats = metaOf(
  ...object('home.house', 'Houses', {
    houseNo: { type: 'text' },
    rent: { type: 'money', currency: 'KES' },
    status: {
      type: 'select',
      options: [
        { id: 'let', label: 'Occupied' },
        { id: 'open', label: 'Vacant' },
      ],
    },
    secret: { type: 'text' },
  }),
  ...object('home.viewing', 'Viewings', { visitor: { type: 'text' }, house: { type: 'relation', target: 'home.house' } }),
);
const lockers = metaOf(
  ...object('store.locker', 'Lockers', {
    tag: { type: 'text' },
    weeklyFee: { type: 'decimal' },
    rentedBy: { type: 'relation', target: 'store.locker' },
  }),
  ...object('store.request', 'Requests', { customer: { type: 'text' }, locker: { type: 'relation', target: 'store.locker' } }),
);
const record = (values: Record<string, unknown>) => ({
  id: 'r1',
  object: 'x',
  version: 1,
  createdAt: '',
  updatedAt: '',
  createdBy: { type: 'user', id: 'u' },
  updatedBy: { type: 'user', id: 'u' },
  values,
});

describe('matching an interface to fields', () => {
  it('guesses the same interface onto two workspaces that keep different things', () => {
    expect(firstGuess(flats, manifest)).toEqual({
      key: 'acme.places',
      version: '1.0.0',
      object: 'home.house',
      fields: { name: { field: 'houseNo' }, price: { field: 'rent' }, free: { field: 'status', is: 'open' } },
      options: { ask: 'Ask' },
      saves: { object: 'home.viewing', fields: { place: 'house', person: 'visitor' } },
    });
    expect(firstGuess(lockers, manifest)).toMatchObject({
      object: 'store.locker',
      fields: { name: { field: 'tag' }, price: { field: 'weeklyFee' }, free: { field: 'rentedBy', is: '' } },
      saves: { object: 'store.request', fields: { place: 'locker', person: 'customer' } },
    });
  });

  it('gives it only what it asked for, under its own names', () => {
    const rows = rowsFor(flats, manifest, firstGuess(flats, manifest), [
      record({ houseNo: 'A1', rent: { amount: '14000.00', currency: 'KES' }, status: 'open', secret: 'owes two months' }),
    ]);
    expect(rows).toEqual([{ id: 'r1', name: 'A1', price: 14000, free: true }]);
    const locker = rowsFor(lockers, manifest, firstGuess(lockers, manifest), [record({ tag: '101', weeklyFee: '920.00', rentedBy: null })]);
    expect(locker).toEqual([{ id: 'r1', name: '101', price: 920, free: true }]);
  });

  it('saves only matched answers, and only about a record it was shown', () => {
    const d = firstGuess(flats, manifest);
    const shown = new Map([['r1', 'A1']]);
    expect(recordFor(flats, manifest, d, { place: 'r1', person: 'Amina', status: 'open' }, shown)).toEqual({
      object: 'home.viewing',
      values: { house: 'r1', visitor: 'Amina' },
    });
    expect(() => recordFor(flats, manifest, d, { place: 'other', person: 'Amina' }, shown)).toThrow(/not on the page/);
  });

  it('keeps what was matched when moving to a newer version', () => {
    const newer = { ...manifest, version: '2.0.0', needs: { ...manifest.needs, floor: { label: 'Floor', type: 'number' as const } } };
    const d = { ...firstGuess(flats, manifest), options: { ask: 'Visit' } };
    expect(moveTo(d, newer)).toEqual({ ...d, version: '2.0.0' });
    expect(sameUse(d, { ...d, options: { ask: 'Ask' } })).toBe(false);
  });
});

describe('the page that holds an interface', () => {
  const state: InterfaceState = {
    client: 'Kilele Court',
    rows: [],
    options: {},
    fitted: [],
    choices: {},
    currency: 'KES',
    formats: { dateFormat: 'DD/MM/YYYY', timeFormat: '24h', numberFormat: '1,234.56' },
    today: '2026-12-29',
    theme: { dark: false, vars: {} },
    fitting: { on: false },
  };
  const onSend = vi.fn(() => Promise.resolve());
  const active = { isActive: true };
  const show = (): { frame: HTMLIFrameElement; say: (m: unknown, from?: unknown) => void } => {
    render(
      <InterfaceFrame name="Places" at={{ key: 'acme.places', version: '1.0.0' }} state={state} onPick={() => undefined} onSend={onSend} />,
    );
    const frame = screen.getByTitle<HTMLIFrameElement>('Places');
    return {
      frame,
      say: (data, from = frame.contentWindow) => {
        window.dispatchEvent(new MessageEvent('message', { data, source: from as Window }));
      },
    };
  };
  const send = { wire: INTERFACE_WIRE, type: 'send', id: 1, values: { person: 'Amina' } };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    Object.defineProperty(navigator, 'userActivation', { value: active, configurable: true });
    active.isActive = true;
    onSend.mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, 'userActivation');
  });

  it('is held apart from the app', () => {
    const { frame } = show();
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(frame.getAttribute('src')).toBe('/v1/interfaces/acme.places/1.0.0/frame');
  });

  it('saves what a person sends, and nothing from another window or of another shape', () => {
    const { say } = show();
    vi.setSystemTime(Date.now() + 6000);
    say(send, window);
    say({ ...send, values: { person: { $ne: 1 } } });
    say({ ...send, object: 'home.house' });
    expect(onSend).not.toHaveBeenCalled();
    say(send);
    expect(onSend).toHaveBeenCalledExactlyOnceWith({ person: 'Amina' });
  });

  it('saves nothing on its own, nor on the strength of a press in the app around it', () => {
    const { say } = show();
    say(send);
    vi.setSystemTime(Date.now() + 6000);
    fireEvent.pointerDown(document.body);
    say(send);
    vi.setSystemTime(Date.now() + 6000);
    active.isActive = false;
    say(send);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('is taken down when it leaves its page', async () => {
    const { frame } = show();
    fireEvent.load(frame);
    fireEvent.load(frame);
    await waitFor(() => {
      expect(screen.queryByTitle('Places')).toBeNull();
    });
    expect(screen.getByRole('alert').textContent).toMatch(/was stopped/);
  });
});
