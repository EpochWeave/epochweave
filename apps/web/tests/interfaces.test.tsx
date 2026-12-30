/** Interfaces (ADR 0051): matching them to a workspace's fields, and the page that holds one. */
import { INTERFACE_WIRE, interfaceManifestSchema, type InterfaceState } from '@ew/shared/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InterfaceFrame } from '../src/features/interfaces/frame';
import { firstGuess, moveTo, rematch, rowsFor, sameUse, takenFrom } from '../src/features/interfaces/domain/matching';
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
    photos: { label: 'Photos', type: 'photos', optional: true, like: ['picture'] },
    free: { label: 'Free', type: 'state', like: ['status', 'rented'], yes: ['vacant'] },
  },
  options: { ask: { label: 'Button', kind: 'words', start: 'Ask' } },
  sends: {
    label: 'A request',
    fields: {
      place: { label: 'The place', type: 'row', like: ['place'] },
      person: { label: 'Who', type: 'text', like: ['visitor', 'customer'] },
    },
    once: ['place'],
  },
  rules: {
    when: { shown: 'one is shown', sent: 'someone books' },
    start: [{ on: 'sent', if: { field: 'need:price', op: 'less', value: '1' }, do: 'stop', with: 'No price yet' }],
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

const rent = { id: 'start1', on: 'sent', if: { field: 'rent', op: 'less', value: '1' }, do: 'stop', with: 'No price yet' };

describe('matching an interface to fields', () => {
  it('guesses the same interface onto two workspaces that keep different things', () => {
    expect(firstGuess(flats, manifest)).toEqual({
      key: 'acme.places',
      version: '1.0.0',
      object: 'home.house',
      fields: { name: { field: 'houseNo' }, price: { field: 'rent' }, free: { field: 'status', is: 'open' } },
      options: { ask: 'Ask' },
      extra: [],
      rules: [rent],
      saves: { object: 'home.viewing', fields: { place: 'house', person: 'visitor' } },
    });
    expect(firstGuess(lockers, manifest)).toMatchObject({
      object: 'store.locker',
      fields: { name: { field: 'tag' }, price: { field: 'weeklyFee' }, free: { field: 'rentedBy', is: '' } },
      rules: [{ if: { field: 'weeklyFee' } }],
      saves: { object: 'store.request', fields: { place: 'locker', person: 'customer' } },
    });
  });

  it('gives it only what it asked for or the workspace chose to show, under its own names', () => {
    const values = { houseNo: 'A1', rent: { amount: '14000.00', currency: 'KES' }, status: 'open', secret: 'owes two months' };
    const d = firstGuess(flats, manifest);
    // The starting rule about the rent runs on the platform: the page is not told what it looks at.
    expect(rowsFor(flats, manifest, d, [record(values)], 'UTC')).toEqual([
      { id: 'r1', cells: { name: 'A1', price: 14000, free: true }, extra: {}, labels: [], facts: {} },
    ]);
    expect(rowsFor(flats, manifest, { ...d, extra: ['status'] }, [record(values)], 'UTC')[0]?.extra).toEqual({ status: 'Vacant' });
    const locker = rowsFor(
      lockers,
      manifest,
      firstGuess(lockers, manifest),
      [record({ tag: '101', weeklyFee: '920.00', rentedBy: null })],
      'UTC',
    );
    expect(locker[0]?.cells).toEqual({ name: '101', price: 920, free: true });
  });

  it('hides and labels records as the workspace says', () => {
    const d = {
      ...firstGuess(flats, manifest),
      rules: [
        { id: 'a', on: 'shown' as const, if: { field: 'status', op: 'is' as const, value: 'let' }, do: 'hide' as const },
        {
          id: 'b',
          on: 'shown' as const,
          if: { field: 'rent', op: 'less' as const, value: '20000' },
          do: 'label' as const,
          with: 'Good price',
        },
      ],
    };
    const of = (status: string, amount: string) => record({ houseNo: status, status, rent: { amount, currency: 'KES' } });
    const rows = rowsFor(flats, manifest, d, [of('let', '9000'), of('open', '14000'), of('open', '50000')], 'UTC');
    expect(rows.map((r) => r.labels)).toEqual([['Good price'], []]);
  });

  it('tells it only which ones are taken, not by whom', () => {
    const kept = [record({ visitor: 'Amina', house: 'r1' })];
    expect(takenFrom(flats, manifest, firstGuess(flats, manifest), kept)).toEqual([{ place: 'r1' }]);
  });

  it('keeps rules about a need when it is matched to another field', () => {
    const d = rematch(firstGuess(flats, manifest), 'price', { field: 'deposit' });
    expect(d.rules).toEqual([{ ...rent, if: { ...rent.if, field: 'deposit' } }]);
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
    names: {},
    extra: [],
    noun: { one: 'House', many: 'Houses' },
    rules: [],
    taken: [],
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
  const onPhoto = vi.fn((_photo: string, _large: boolean) => Promise.resolve<Blob | null>(null));
  const active = { isActive: true };
  const show = (): { frame: HTMLIFrameElement; say: (m: unknown, from?: unknown) => void } => {
    render(
      <InterfaceFrame
        name="Places"
        at={{ key: 'acme.places', version: '1.0.0' }}
        state={state}
        onPick={() => undefined}
        onSend={onSend}
        onPhoto={onPhoto}
      />,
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
    expect(onSend).toHaveBeenCalledExactlyOnceWith({ values: { person: 'Amina' }, lines: [] });
  });

  it('saves nothing on its own, nor on the strength of a press in the app around it', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const { say } = show();
    active.isActive = false;
    say(send);
    await vi.advanceTimersByTimeAsync(6000);
    fireEvent.pointerDown(document.body);
    active.isActive = true;
    say(send);
    // The press in the app has had its time by then, and nothing was pressed in the interface.
    active.isActive = false;
    await vi.advanceTimersByTimeAsync(6000);
    say(send);
    await vi.advanceTimersByTimeAsync(6000);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('saves what was pressed in it soon after a press in the app, once that one no longer counts', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const { say } = show();
    say(send);
    await vi.advanceTimersByTimeAsync(4000);
    expect(onSend).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1500);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('forgets what was waiting when it is taken away', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const { say } = show();
    say(send);
    cleanup();
    await vi.advanceTimersByTimeAsync(6000);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('asks the app for a picture, and may ask for nothing but one', () => {
    const { say } = show();
    say({ wire: INTERFACE_WIRE, type: 'photo', photo: 'https://elsewhere.test/x.jpg', large: true });
    expect(onPhoto).not.toHaveBeenCalled();
    say({ wire: INTERFACE_WIRE, type: 'photo', photo: '01a2c22b-1aa9-7c12-8189-c1ed5932e67c', large: true });
    expect(onPhoto).toHaveBeenCalledExactlyOnceWith('01a2c22b-1aa9-7c12-8189-c1ed5932e67c', true);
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
