/** The first records of a system someone just built: numbered names, a file from the old one, and lists in an order people know. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { field, object, openLodge, type Lodge } from './lodge';

const JOB = 'custom.jobcard';
const PART = 'custom.part';
const OWNER = 'custom.keeper';
let lodge: Lodge;

beforeAll(async () => {
  lodge = await openLodge();
  await lodge.apply(
    object(OWNER, 'Keeper', 'Keepers', 'name'),
    field(OWNER, 'name', 'text', 'Name', { required: true }),
    object(JOB, 'Job card', 'Job cards', 'number'),
    field(JOB, 'number', 'text', 'Number', { required: true, sequence: { pattern: 'JC-{YYYY}-{###}', on: 'create' } }),
    field(JOB, 'keeper', 'relation', 'Keeper', { target: OWNER }),
    object(PART, 'Part', 'Parts', 'name'),
    field(PART, 'name', 'text', 'Name', { required: true }),
    field(PART, 'code', 'text', 'Code', { unique: true }),
  );
}, 120_000);
afterAll(() => lodge.close());

describe('records of a new system', () => {
  it('get a number that is also needed from the platform, not from people', async () => {
    expect((await lodge.add(JOB, {})).values['number']).toBe('JC-2026-001');
    expect((await lodge.add(JOB, {})).values['number']).toBe('JC-2026-002');
  });

  it('are named in what is refused as people know them', async () => {
    const said = (values: Record<string, unknown>): Promise<string> =>
      lodge.add(PART, values).then(
        () => 'saved',
        (e: unknown) => (e instanceof Error ? e.message : String(e)),
      );
    expect(await said({ code: 'P-1' })).toBe('Name is required');
    expect(await said({ name: 'Oil filter', code: 'P-1' })).toBe('saved');
    expect(await said({ name: 'Air filter', code: 'P-1' })).toContain('Another part already has this code');
  });

  it('are checked before a file goes in: a code used twice in it, or here already', async () => {
    const rows = [
      { name: 'Belt', code: 'P-7' },
      { name: 'Hose', code: 'P-1' },
      { name: 'Pump', code: 'P-7' },
    ];
    const r = await lodge.run<{ ok: boolean; errors: { row: number; message: string }[] }>('records.import', {
      object: PART,
      rows,
      check: true,
    });
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.row).sort()).toEqual([2, 3]);
  });

  it('keep the order of the file they came from, and sort links by name', async () => {
    const names = Array.from({ length: 40 }, (_, i) => `Keeper ${String((i * 7) % 40).padStart(2, '0')}`);
    await lodge.run('records.import', { object: OWNER, rows: names.map((name) => ({ name })) });
    const kept = (await lodge.run<{ records: RecordJson[] }>('records.list', { object: OWNER, limit: 100 })).records;
    expect(kept.map((r) => r.values['name'])).toEqual(names);
    for (const n of ['Keeper 30', 'Keeper 02', 'Keeper 17']) await lodge.add(JOB, { keeper: kept.find((r) => r.values['name'] === n)?.id });
    const sorted = await lodge.run<{ records: RecordJson[] }>('records.list', {
      object: JOB,
      filter: [{ field: 'keeper', op: 'isNull', value: false }],
      sort: [{ field: 'keeper', direction: 'asc' }],
    });
    const nameOf = new Map<unknown, unknown>(kept.map((r) => [r.id, r.values['name']]));
    expect(sorted.records.map((r) => nameOf.get(r.values['keeper']))).toEqual(['Keeper 02', 'Keeper 17', 'Keeper 30']);
  });
});
