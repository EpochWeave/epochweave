/** Checks, stages, numbers and copied values as the Builder writes them, held by the platform when records are saved. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { checksModel, type Check, type FieldProps } from '@ew/shared/contracts';
import { define, field, object, openLodge, ROOM, type Lodge } from './lodge';

const STAY = 'custom.stay';
const KES = (amount: string) => ({ amount, currency: 'KES' });
const props: Record<string, Partial<FieldProps>> = {
  name: { type: 'text' },
  arrives: { type: 'date' },
  departs: { type: 'date' },
  checkIn: { type: 'datetime' },
  guests: { type: 'integer' },
  total: { type: 'money', currency: 'KES' },
  paid: { type: 'money', currency: 'KES' },
  kind: {
    type: 'select',
    options: [
      { id: 'tent', label: 'Tent' },
      { id: 'house', label: 'House' },
    ],
  },
  agreed: { type: 'boolean' },
  room: { type: 'relation', target: ROOM },
  rate: { type: 'money', currency: 'KES', fillFrom: 'room.rate' },
  number: { type: 'text', sequence: { pattern: 'ST-{YYYY}-{###}', on: 'booked' } },
  stage: { type: 'status', options: ['asked', 'booked', 'gone'].map((id) => ({ id, label: id })) },
};
const fields = Object.entries(props).map(([key, p]): FieldProps => ({ object: STAY, key, label: key, type: 'text', ...p }));
const rules = (checks: Check[], on: 'save' | 'transition') => checksModel(checks, { object: STAY, name: 'Checks of stays', on }, fields);
let lodge: Lodge;
const save = (values: Record<string, unknown>): Promise<string> =>
  lodge.add(STAY, { name: 'S', agreed: true, ...values }).then(
    () => 'saved',
    (e: unknown) => (e instanceof Error ? e.message : String(e)),
  );

beforeAll(async () => {
  lodge = await openLodge();
  await lodge.apply(
    object(STAY, 'Stay', 'Stays', 'name'),
    ...fields.map(({ object: of, key, type, label, ...more }) => field(of, key, type, label, more)),
    define(`model:${STAY}.checks`, 'model', {
      ...rules(
        [
          { field: 'departs', is: 'more', other: 'arrives', message: 'Leave after you arrive' },
          { field: 'arrives', is: 'atLeast', value: '2026-01-05', message: 'Not before we opened' },
          { field: 'checkIn', is: 'atLeast', other: 'arrives', message: 'Checked in too early' },
          { field: 'guests', is: 'atMost', value: '6', message: 'At most six' },
          { field: 'paid', is: 'atMost', other: 'total', message: 'Paid too much' },
          { field: 'total', is: 'atLeast', value: '100.50', message: 'Too cheap' },
          { field: 'kind', is: 'isNot', value: 'house', message: 'The house is closed' },
          { field: 'agreed', is: 'is', value: 'true', message: 'They must agree' },
          { field: 'guests', is: 'filled', when: [{ field: 'kind', is: 'is', value: 'tent' }], message: 'Say how many for a tent' },
          {
            field: 'paid',
            is: 'filled',
            when: [
              { field: 'total', is: 'more', value: '50000' },
              { field: 'kind', is: 'isNot', value: 'tent' },
            ],
            message: 'A large stay is paid first',
          },
        ],
        'save',
      ),
    }),
    define(`model:${STAY}.toBooked`, 'model', {
      ...rules(
        [
          { field: 'room', is: 'filled', message: 'Choose a room first' },
          { field: 'paid', is: 'more', value: '0', message: 'A deposit comes first' },
        ],
        'transition',
      ),
    }),
    define(`flow:${STAY}`, 'flow', {
      object: STAY,
      field: 'stage',
      name: 'Stay',
      initial: 'asked',
      states: {
        asked: { label: 'Asked', on: { book: { target: 'booked', label: 'Book', guard: `model:${STAY}.toBooked`, roles: ['owner'] } } },
        booked: { label: 'Booked', lock: true, on: { leave: { target: 'gone' } } },
        gone: { label: 'Gone', type: 'final' },
      },
    }),
  );
}, 120_000);
afterAll(() => lodge.close());

describe('checks made in the Builder', () => {
  it('refuse what is not so, in the words that were written, and let empty fields be', async () => {
    expect(await save({})).toBe('saved');
    expect(await save({ arrives: '2026-02-01', departs: '2026-02-03', guests: 6, total: KES('100.50'), paid: KES('100.50') })).toBe(
      'saved',
    );
    expect(await save({ arrives: '2026-02-03', departs: '2026-02-03' })).toBe('Leave after you arrive');
    expect(await save({ arrives: '2026-01-04' })).toBe('Not before we opened');
    expect(await save({ arrives: '2026-02-01', checkIn: '2026-01-31T10:00:00Z' })).toBe('Checked in too early');
    expect(await save({ arrives: '2026-02-01', checkIn: '2026-02-01T10:00:00Z' })).toBe('saved');
    expect(await save({ guests: 7 })).toBe('At most six');
    expect(await save({ total: KES('200'), paid: KES('200.01') })).toBe('Paid too much');
    expect(await save({ total: KES('100.49') })).toBe('Too cheap');
    expect(await save({ kind: 'house' })).toBe('The house is closed');
    expect(await save({ kind: 'tent', guests: 2 })).toBe('saved');
    expect(await save({ agreed: false })).toBe('They must agree');
    expect(await save({ agreed: null })).toBe('They must agree');
  });

  it('ask only of the records they are about', async () => {
    expect(await save({ kind: 'tent' })).toBe('Say how many for a tent');
    // Without a kind it is not a tent; the second asks for both of its conditions.
    expect(await save({})).toBe('saved');
    expect(await save({ total: KES('60000') })).toBe('A large stay is paid first');
    expect(await save({ total: KES('60000'), paid: KES('1000') })).toBe('saved');
    expect(await save({ total: KES('60000'), kind: 'tent', guests: 1 })).toBe('saved');
    expect(await save({ total: KES('40000') })).toBe('saved');
  });
});

describe('stages made in the Builder', () => {
  it('take records that were there before them as being in the first one', async () => {
    const visit = 'custom.visit';
    await lodge.apply(object(visit, 'Visit', 'Visits', 'name'), field(visit, 'name', 'text', 'Name'));
    const old = await lodge.add(visit, { name: 'Before' });
    const options = ['open', 'closed'].map((id) => ({ id, label: id }));
    await lodge.apply(
      field(visit, 'stage', 'status', 'Stage', { options }),
      define(`flow:${visit}.stage`, 'flow', {
        object: visit,
        field: 'stage',
        name: 'Visit',
        initial: 'open',
        states: { open: { on: { close: { target: 'closed' } } }, closed: { type: 'final' } },
      }),
    );
    const at = { object: visit, id: old.id };
    expect(await lodge.run('records.transitions', at)).toMatchObject([{ event: 'close', from: 'open', to: 'closed', allowed: true }]);
    const moved = await lodge.run<RecordJson>('records.transition', { ...at, version: 1, event: 'close' });
    expect(moved.values['stage']).toBe('closed');
  });

  it('ask a condition of its own move only', async () => {
    const visit = 'custom.errand';
    const done = `model:${visit}.toDone`;
    await lodge.apply(
      object(visit, 'Errand', 'Errands', 'name'),
      field(visit, 'name', 'text', 'Name'),
      field(visit, 'who', 'text', 'Who'),
      field(visit, 'stage', 'status', 'Stage', { options: ['open', 'going', 'done'].map((id) => ({ id, label: id })) }),
      define(done, 'model', {
        ...checksModel([{ field: 'who', is: 'filled', message: 'Say who did it' }], { object: visit, name: 'To done', on: 'transition' }, [
          { key: 'who', label: 'Who', type: 'text' },
        ]),
      }),
      define(`flow:${visit}.stage`, 'flow', {
        object: visit,
        field: 'stage',
        name: 'Errand',
        initial: 'open',
        states: {
          open: { on: { go: { target: 'going' } } },
          going: { on: { finish: { target: 'done', guard: done } } },
          done: { type: 'final' },
        },
      }),
    );
    const { id } = await lodge.add(visit, { name: 'Post' });
    const move = (version: number, event: string) => lodge.run<RecordJson>('records.transition', { object: visit, id, version, event });
    expect((await move(1, 'go')).values['stage']).toBe('going');
    await expect(move(2, 'finish')).rejects.toThrow('Say who did it');
  });

  it('open only when their conditions hold and to the roles named, then lock and number the record', async () => {
    const room = await lodge.add(ROOM, { name: 'Fig', code: 'F9', rate: KES('9000') });
    const stay = await lodge.add(STAY, { name: 'Amina', agreed: true, total: KES('9000'), room: room.id });
    expect(stay.values).toMatchObject({ rate: KES('9000'), number: null });
    const book = (version: number) => lodge.run<RecordJson>('records.transition', { object: STAY, id: stay.id, version, event: 'book' });
    await expect(book(1)).rejects.toThrow('A deposit comes first');
    await lodge.run('records.update', { object: STAY, id: stay.id, version: 1, values: { paid: KES('3000') } });
    const helper = await lodge.staff('Helper', { objects: { '*': { read: 'all', create: true, update: 'all' } } });
    expect(await lodge.refusal('records.transition', { object: STAY, id: stay.id, version: 2, event: 'book' }, helper)).not.toBe('OK');
    const booked = await book(2);
    expect(booked.values).toMatchObject({ stage: 'booked', number: 'ST-2026-001' });
    expect(await lodge.refusal('records.update', { object: STAY, id: stay.id, version: booked.version, values: { guests: 2 } })).not.toBe(
      'OK',
    );
  });
});
