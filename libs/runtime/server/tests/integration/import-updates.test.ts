/** Importing a file over records that are already there: a price list that comes back from Excel. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { BOOKING, GUEST, openLodge, ROOM, type Lodge, type Person } from './lodge';

interface Result {
  readonly ok: boolean;
  readonly created?: number;
  readonly updated?: number;
  readonly unchanged?: number;
  readonly skipped?: number;
  readonly changes?: readonly { title: string; field: string; from: unknown; to: unknown }[];
  readonly errors: readonly { row: number; message: string }[];
}
let lodge: Lodge;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const kes = (amount: string) => ({ amount, currency: 'KES' });
const load = (rows: Record<string, string>[], more: Record<string, unknown> = {}, who?: Person): Promise<Result> =>
  lodge.run<Result>('records.import', { object: ROOM, rows, match: { field: 'code', others: 'create' }, ...more }, who);
const rooms = async (): Promise<Record<string, unknown>> =>
  Object.fromEntries<unknown>(
    (await lodge.run<{ records: RecordJson[] }>('records.list', { object: ROOM })).records.map((r) => [
      text(r.values['code']),
      r.values['rate'],
    ]),
  );

beforeAll(async () => {
  lodge = await openLodge();
  await lodge.add(ROOM, { name: 'Acacia tent', code: 'ACA', kind: 'tent', rate: kes('9500') });
  await lodge.add(ROOM, { name: 'Fig cottage', code: 'FIG', kind: 'cottage', rate: kes('16000') });
}, 120_000);
afterAll(() => lodge.close());

describe('an import that updates', () => {
  const rows: Record<string, string>[] = [
    { code: ' aca ', name: 'Acacia tent', rate: '9,500.00' },
    { code: 'FIG', name: '', rate: 'KES 17,500' },
    { code: 'OLI', name: 'Olive cottage', rate: '16000', kind: 'Cottage' },
  ];

  it('says first what would change, and saves nothing', async () => {
    const checked = await load(rows, { check: true });
    expect(checked).toMatchObject({ ok: true, created: 1, updated: 1, unchanged: 1, skipped: 0 });
    expect(checked.changes).toEqual([{ row: 2, title: 'Fig cottage', field: 'rate', from: kes('16000'), to: kes('17500') }]);
    expect(await rooms()).toEqual({ ACA: kes('9500'), FIG: kes('16000') });
  });

  it('changes what is there, adds what is not, and leaves alone what a row does not say', async () => {
    expect(await load(rows)).toMatchObject({ ok: true, created: 1, updated: 1, unchanged: 1 });
    expect(await rooms()).toEqual({ ACA: kes('9500'), FIG: kes('17500'), OLI: kes('16000') });
    const { records } = await lodge.run<{ records: RecordJson[] }>('records.list', { object: ROOM, search: 'Fig' });
    expect(records[0]?.values).toMatchObject({ name: 'Fig cottage', kind: 'cottage' });
    expect(records[0]?.version).toBe(2);
  });

  it('can leave out or refuse rows of nothing it knows', async () => {
    const row = [{ code: 'NEW', name: 'New one' }];
    expect(await load(row, { match: { field: 'code', others: 'skip' } })).toMatchObject({ ok: true, created: 0, skipped: 1 });
    expect((await load(row, { match: { field: 'code', others: 'refuse' } })).errors).toEqual([
      { row: 1, message: 'no room has this code' },
    ]);
  });

  it('saves nothing when a row is not clear about its record', async () => {
    await lodge.add(GUEST, { name: 'Joy', phone: '0712 000 105' });
    await lodge.add(GUEST, { name: 'Joy', phone: '0722 000 105' });
    const guests = (list: Record<string, string>[], field: string): Promise<Result> =>
      lodge.run('records.import', { object: GUEST, rows: list, match: { field, others: 'create' } });
    const unclear = await guests([{ name: 'joy', notes: 'x' }, { name: '', notes: 'y' }, { name: 'Omar' }, { name: 'OMAR' }], 'name');
    expect(unclear.errors.map((e) => e.message)).toEqual([
      '2 guests have this name',
      'Name is empty, so nothing says which guest this is',
      'the same name as row 3',
    ]);
    expect(await guests([{ phone: '0712000105', notes: 'Birthday in May' }], 'phone')).toMatchObject({ ok: true, updated: 1, created: 0 });
  });

  it('is all or nothing, and keeps to the person’s rights', async () => {
    const before = await rooms();
    const bad = await load([
      { code: 'ACA', rate: '1' },
      { code: 'FIG', rate: 'cheap' },
    ]);
    expect(bad.errors).toEqual([{ row: 2, message: 'Rate: "cheap" is not an amount' }]);
    const reader = await lodge.staff('Reader', { objects: { [ROOM]: { read: 'all', create: true } } });
    const refused = await load([{ code: 'ACA', rate: '1' }], {}, reader);
    expect(refused).toMatchObject({ ok: false });
    expect(await rooms()).toEqual(before);
    const clerk = await lodge.staff('Clerk', { objects: { [ROOM]: { read: 'all', update: 'all' } } });
    expect(await load([{ code: 'ACA', rate: '9900' }], { match: { field: 'code', others: 'skip' } }, clerk)).toMatchObject({ updated: 1 });
    expect(await lodge.refusal('records.import', { object: ROOM, rows, match: { field: 'code', others: 'create' } }, clerk)).toBe(
      'FORBIDDEN',
    );
  });

  it('cannot match by a choice or a link', async () => {
    expect(
      await lodge.refusal('records.import', { object: BOOKING, rows: [{ guest: 'Joy' }], match: { field: 'guest', others: 'skip' } }),
    ).toBe('VALIDATION_FAILED');
  });
});
