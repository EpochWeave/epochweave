/** Checks that other records may not break either, as a workspace chooses: here, stock that may not go below nothing. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { checksModel, fieldPropsSchema, readChecks, type Check, type FieldProps } from '@ew/shared/contracts';
import { define, field, object, openLodge, options, type Lodge, type Person } from './lodge';

const ITEM = 'custom.item';
const MOVE = 'custom.move';
let lodge: Lodge;
let fields: FieldProps[];
let clerk: Person;

const ENOUGH: Check = {
  field: 'left',
  is: 'atLeast',
  value: '0',
  when: [{ field: 'kind', is: 'is', value: 'counted' }],
  always: true,
  message: 'There is not enough left',
};
const check = (c: Check): Promise<void> =>
  lodge.apply(define(`model:${ITEM}.checks`, 'model', { ...checksModel([c], { object: ITEM, name: 'Checks', on: 'save' }, fields) }));
const item = (name: string, kind = 'counted'): Promise<RecordJson> => lodge.add(ITEM, { name, kind });
const move = (of: RecordJson, qty: number, who?: Person): Promise<RecordJson> =>
  lodge.add(MOVE, { title: String(qty), item: of.id, qty }, who);
const fresh = (r: RecordJson, of = ITEM): Promise<RecordJson> => lodge.run('records.get', { object: of, id: r.id });
const left = async (r: RecordJson): Promise<unknown> => Number((await fresh(r)).values['left']);
const refused = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => 'saved',
    (e: unknown) => (e instanceof Error ? e.message : String(e)),
  );

beforeAll(async () => {
  lodge = await openLodge();
  await lodge.apply(
    object(ITEM, 'Item', 'Items', 'name'),
    field(ITEM, 'name', 'text', 'Name'),
    field(ITEM, 'kind', 'select', 'Kind', options('Counted', 'Loose')),
    field(ITEM, 'left', 'integer', 'Left'),
    object(MOVE, 'Move', 'Moves', 'title'),
    field(MOVE, 'title', 'text', 'Title'),
    field(MOVE, 'item', 'relation', 'Item', { target: ITEM }),
    field(MOVE, 'qty', 'integer', 'Quantity'),
    define(`model:${ITEM}.left`, 'model', {
      name: 'Left',
      object: ITEM,
      purpose: 'calculation',
      on: 'save',
      outputs: ['left'],
      emptyIsZero: ['moved'],
      aggregates: { moved: { measure: 'sum', object: MOVE, field: 'qty', where: [{ field: 'item', op: 'eq', this: 'id' }] } },
      elements: [
        { id: 'moved', kind: 'input', name: 'moved', type: 'number' },
        { id: 'left', kind: 'value', name: 'left', formula: 'moved' },
      ],
    }),
  );
  const { components } = await lodge.run<{ components: { type: string; props: Record<string, unknown> }[] }>('metadata.resolved');
  fields = components.filter((c) => c.type === 'field' && c.props['object'] === ITEM).map((c) => fieldPropsSchema.parse(c.props));
  clerk = await lodge.staff('Clerk', { objects: { [MOVE]: { read: 'all', create: true } } });
}, 120_000);
afterAll(() => lodge.close());

it('is read back as it was set', () => {
  expect(readChecks(checksModel([ENOUGH], { object: ITEM, name: 'Checks', on: 'save' }, fields), fields)).toEqual([ENOUGH]);
});

it('lets a workspace that did not choose it go below nothing', async () => {
  const { always: _, ...onSaveOnly } = ENOUGH;
  await check(onSaveOnly);
  const rope = await item('Rope');
  await move(rope, -2);
  expect(await left(rope)).toBe(-2);
});

it('refuses a record that would break it, whichever way it would, and saves nothing of it', async () => {
  await check(ENOUGH);
  const tent = await item('Tent');
  const bought = await move(tent, 5);
  const sold = await move(tent, -3);
  expect(await refused(move(tent, -3))).toBe('Tent: There is not enough left');
  expect(await refused(lodge.run('records.update', { object: MOVE, id: sold.id, version: sold.version, values: { qty: -6 } }))).toContain(
    'Tent',
  );
  expect(await refused(lodge.run('records.delete', { object: MOVE, id: bought.id, version: bought.version }))).toContain('Tent');
  expect(await left(tent)).toBe(2);
  await move(tent, -2);
  expect(await left(tent)).toBe(0);
});

it('asks it only of what its conditions say', async () => {
  const sand = await item('Sand', 'loose');
  await move(sand, -4);
  expect(await left(sand)).toBe(-4);
});

it('gives the last one to one of two who take it at the same moment', async () => {
  const lamp = await item('Lamp');
  await move(lamp, 1);
  const both = await Promise.all([refused(move(lamp, -1)), refused(move(lamp, -1))]);
  expect(both.sort()).toEqual(['Lamp: There is not enough left', 'saved']);
  expect(await left(lamp)).toBe(0);
});

it('lets one that was short before be made good bit by bit and be edited, but not get shorter', async () => {
  await lodge.apply({ op: 'removeEntry', id: `model:${ITEM}.checks` });
  const mat = await item('Mat');
  await move(mat, -5);
  await check(ENOUGH);
  await move(mat, 2);
  expect(await left(mat)).toBe(-3);
  expect(await refused(move(mat, -1))).toContain('Mat');
  const now = await fresh(mat);
  await lodge.run('records.update', { object: ITEM, id: mat.id, version: now.version, values: { name: 'Mat, blue' } });
  expect((await fresh(mat)).values['name']).toBe('Mat, blue');
});

it('does not name a record to someone who may not see it', async () => {
  const safe = await item('Secret stove');
  expect(await refused(move(safe, -1, clerk))).toBe('There is not enough left');
});
