/** What happens to someone's change when the record was saved again after they opened it. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { RecordJson } from '@ew/platform/data';
import { BOOKING, openLodge, type Lodge } from './lodge';

let lodge: Lodge;
beforeAll(async () => {
  lodge = await openLodge();
}, 120_000);
afterAll(() => lodge.close());

const get = (id: string) => lodge.run<RecordJson>('records.get', { object: BOOKING, id });
const by = (person: string, workflow: boolean) => {
  const via = { workflow: 'workflow:custom.fill', run: randomUUID(), depth: 1 };
  return { type: 'user' as const, id: person, ...(workflow ? { via } : {}) };
};
/** Saved by a workflow (or by a person) while someone has the record open. */
const saved = async (id: string, values: Record<string, unknown>, workflow = true): Promise<void> => {
  const actor = by(lodge.owner.id, workflow);
  const ctx = { tenantId: lodge.ws, actor, access: lodge.p.access.for(lodge.ws, actor) };
  await lodge.p.bus.execute(ctx, 'records.update', { object: BOOKING, id, version: (await get(id)).version, values });
};
const move = (id: string, version: number) => lodge.refusal('records.transition', { object: BOOKING, id, version, event: 'confirm' });
const edit = (id: string, version: number, values: Record<string, unknown>) =>
  lodge.refusal('records.update', { object: BOOKING, id, version, values });

it('goes on top of workflows that filled in other fields', async () => {
  const made = await lodge.add(BOOKING, { reference: 'ML-1' });
  await saved(made.id, { arrives: '2027-01-02' });
  expect(await edit(made.id, made.version, { reference: 'ML-1b' })).toBe('OK');
  expect((await get(made.id)).values).toMatchObject({ arrives: '2027-01-02', reference: 'ML-1b' });

  const next = await lodge.add(BOOKING, { reference: 'ML-2' });
  await saved(next.id, { arrives: '2027-01-03' });
  expect(await move(next.id, next.version)).toBe('OK');
  expect((await get(next.id)).values).toMatchObject({ arrives: '2027-01-03', stage: 'confirmed' });
});

it('is refused when a workflow filled in the same field, or changed what they were looking at', async () => {
  const made = await lodge.add(BOOKING, { reference: 'ML-3' });
  await saved(made.id, { arrives: '2027-01-02' });
  expect(await edit(made.id, made.version, { arrives: '2027-02-02' })).toBe('VERSION_CONFLICT');
  const seen = await get(made.id);
  await saved(made.id, { arrives: '2027-03-02' });
  expect(await move(made.id, seen.version)).toBe('VERSION_CONFLICT');
  expect(await edit(made.id, seen.version, { reference: 'ML-3b' })).toBe('VERSION_CONFLICT');
});

it('is refused when a person changed the record, also when a workflow did so afterwards', async () => {
  const made = await lodge.add(BOOKING, { reference: 'ML-4' });
  await saved(made.id, { arrives: '2027-01-02' }, false);
  expect(await move(made.id, made.version)).toBe('VERSION_CONFLICT');
  await saved(made.id, { room: null });
  expect(await edit(made.id, made.version, { reference: 'ML-4b' })).toBe('VERSION_CONFLICT');
  expect(await move(made.id, 99)).toBe('VERSION_CONFLICT');
});
