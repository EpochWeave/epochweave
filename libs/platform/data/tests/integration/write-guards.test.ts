import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor, FieldProps, ObjectProps } from '@ew/shared/contracts';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { DomainError } from '@ew/shared/utils';
import { desiredTables, RecordRepository, syncSchema, type ObjectModel, type WriteGuards } from '../../src';

// ADR 0021: parents locked under a share lock, guards checked again under the row lock, gap-free numbers.
const A = '00000000-0000-7000-8000-0000000021a1';
const B = '00000000-0000-7000-8000-0000000021b1';
const me: Actor = { type: 'user', id: '00000000-0000-7000-8000-0000000021c1' };

const entryObj: ObjectProps = { key: 'gl.entry', labelSingular: 'Entry', labelPlural: 'Entries' };
const lineObj: ObjectProps = { key: 'gl.line', labelSingular: 'Line', labelPlural: 'Lines' };
const fields: FieldProps[] = [
  { object: 'gl.entry', key: 'number', type: 'text', label: 'Number' },
  { object: 'gl.entry', key: 'status', type: 'status', label: 'Status' },
  { object: 'gl.line', key: 'entry', type: 'relation', label: 'Entry', target: 'gl.entry', parent: true },
  { object: 'gl.line', key: 'amount', type: 'decimal', label: 'Amount' },
];
const tables = desiredTables([entryObj, lineObj], fields);
const model = (o: ObjectProps): ObjectModel => {
  const table = tables.find((x) => x.object === o.key);
  if (!table) throw new Error('no table');
  return { object: o, fields: fields.filter((f) => f.object === o.key), table };
};
const entry = model(entryObj);
const line = model(lineObj);

let t: TestDatabase;
let repo: RecordRepository;
const ctx = { tenantId: A, actor: me };

async function failure(p: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return { code: e.code, message: e.message };
    throw e;
  }
  return { code: 'OK', message: '' };
}
const lockedParent = (id: string): WriteGuards => ({
  parents: [{ model: entry, id, field: 'status', blocked: ['posted'], message: 'This entry is posted; reverse it instead' }],
});
const numbering = (prefix: string): WriteGuards => ({
  sequences: [{ field: 'number', counter: 'field:gl.entry.number', prefix, render: (n) => `${prefix}${String(n).padStart(4, '0')}` }],
});
const post = (id: string, version: number, guards?: WriteGuards) =>
  repo.transition(ctx, entry, id, version, { field: 'status', event: 'post', from: 'draft', to: 'posted' }, guards);

beforeAll(async () => {
  t = await createTestDatabase();
  for (const id of [A, B]) {
    await t.db.provisionTenant(id, id);
    await syncSchema(t.owner, id, tables);
  }
  repo = new RecordRepository(t.db);
});
afterAll(async () => {
  await t.drop();
});

describe('write guards', () => {
  it('refuse adding, changing or deleting a line of a locked parent, and allow it while the parent is open', async () => {
    const e = await repo.create(ctx, entry, { status: 'draft' });
    const l = await repo.create(ctx, line, { entry: e.id, amount: '10' }, { guards: lockedParent(e.id) });
    await post(e.id, e.version);
    expect(await failure(repo.create(ctx, line, { entry: e.id, amount: '5' }, { guards: lockedParent(e.id) }))).toEqual({
      code: 'CONFLICT',
      message: 'This entry is posted; reverse it instead',
    });
    expect((await failure(repo.update(ctx, line, l.id, l.version, { amount: '11' }, lockedParent(e.id)))).code).toBe('CONFLICT');
    expect((await failure(repo.delete(ctx, line, l.id, l.version, lockedParent(e.id)))).code).toBe('CONFLICT');
    expect((await repo.get(ctx, line, l.id))?.values['amount']).toBe('10');
  });

  it('check a transition again under its row lock: a line committed meanwhile is counted', async () => {
    const e = await repo.create(ctx, entry, { status: 'draft' });
    await repo.create(ctx, line, { entry: e.id, amount: '10' }, { guards: lockedParent(e.id) });
    // The decision outside the transaction saw one line; another arrives before the move is written.
    await repo.create(ctx, line, { entry: e.id, amount: '-3' }, { guards: lockedParent(e.id) });
    const verify: WriteGuards['verify'] = async (tx) => {
      const total = await tx.aggregate(line, { measure: 'sum', field: 'amount', filter: [{ field: 'entry', op: 'eq', value: e.id }] });
      if (total !== '7') throw new DomainError('VALIDATION_FAILED', `Lines add up to ${JSON.stringify(total)}`);
    };
    await post(e.id, e.version, { verify });
    const failing: WriteGuards['verify'] = () => Promise.reject(new DomainError('VALIDATION_FAILED', 'Debits and credits differ'));
    const e2 = await repo.create(ctx, entry, { status: 'draft' });
    expect(await failure(post(e2.id, e2.version, { verify: failing }))).toEqual({
      code: 'VALIDATION_FAILED',
      message: 'Debits and credits differ',
    });
    expect((await repo.get(ctx, entry, e2.id))?.values['status']).toBe('draft');
  });

  it('serialise a line write with posting its parent: the line is either counted or refused', async () => {
    for (let round = 0; round < 10; round++) {
      const e = await repo.create(ctx, entry, { status: 'draft' });
      let seen: unknown = null;
      const verify: WriteGuards['verify'] = async (tx) => {
        seen = await tx.aggregate(line, { measure: 'count', filter: [{ field: 'entry', op: 'eq', value: e.id }] });
      };
      const [posted, added] = await Promise.allSettled([
        post(e.id, e.version, { verify }),
        repo.create(ctx, line, { entry: e.id, amount: '1' }, { guards: lockedParent(e.id) }),
      ]);
      expect(posted.status).toBe('fulfilled');
      const lines = await repo.aggregate(ctx, line, { measure: 'count', filter: [{ field: 'entry', op: 'eq', value: e.id }] });
      // Counted by the guard exactly when it was saved.
      expect(seen).toBe(lines);
      if (added.status === 'rejected') expect((added.reason as DomainError).code).toBe('CONFLICT');
    }
  });

  it('number records without gaps: per prefix, given back on rollback, never twice under concurrency', async () => {
    const a = await repo.create(ctx, entry, { status: 'draft' }, { guards: numbering('GJ-2026-') });
    const b = await repo.create(ctx, entry, { status: 'draft' }, { guards: numbering('GJ-2026-') });
    const other = await repo.create(ctx, entry, { status: 'draft' }, { guards: numbering('SJ-2026-') });
    expect([a.values['number'], b.values['number'], other.values['number']]).toEqual(['GJ-2026-0001', 'GJ-2026-0002', 'SJ-2026-0001']);
    // A write that fails after taking a number gives it back.
    const refuse: WriteGuards = { ...numbering('GJ-2026-'), parents: lockedParent((await post(a.id, a.version)).id).parents ?? [] };
    expect(
      (
        await failure(
          repo.create(ctx, entry, { status: 'draft' }, { guards: { ...refuse, sequences: numbering('GJ-2026-').sequences ?? [] } }),
        )
      ).code,
    ).toBe('CONFLICT');
    const c = await repo.create(ctx, entry, { status: 'draft' }, { guards: numbering('GJ-2026-') });
    expect(c.values['number']).toBe('GJ-2026-0003');
    // Twenty writers at once: twenty different numbers, no gaps.
    const many = await Promise.all(
      Array.from({ length: 20 }, () => repo.create(ctx, entry, { status: 'draft' }, { guards: numbering('CJ-2026-') })),
    );
    expect(many.map((r) => r.values['number']).sort()).toEqual(
      Array.from({ length: 20 }, (_, i) => `CJ-2026-${String(i + 1).padStart(4, '0')}`),
    );
    // Another workspace has its own counters.
    const elsewhere = await repo.create({ tenantId: B, actor: me }, entry, { status: 'draft' }, { guards: numbering('GJ-2026-') });
    expect(elsewhere.values['number']).toBe('GJ-2026-0001');
  });

  it('give a number when a record enters a state, in the same write', async () => {
    const e = await repo.create(ctx, entry, { status: 'draft' });
    const posted = await post(e.id, e.version, numbering('PJ-2026-'));
    expect(posted.values).toMatchObject({ status: 'posted', number: 'PJ-2026-0001' });
  });
});

describe('creating many records', () => {
  it('saves every row with its own number, or none when one fails', async () => {
    const made = await repo.createMany(ctx, entry, [
      { values: { status: 'draft' }, guards: numbering('IM-2026-') },
      { values: { status: 'draft' }, guards: numbering('IM-2026-') },
    ]);
    expect(made.map((r) => r.values['number'])).toEqual(['IM-2026-0001', 'IM-2026-0002']);
    const posted = await post((await repo.create(ctx, entry, { status: 'draft' })).id, 1);
    const before = await repo.aggregate(ctx, line, { measure: 'count', filter: [] });
    expect(
      (
        await failure(
          repo.createMany(ctx, line, [
            { values: { entry: made[0]?.id, amount: '1' }, guards: lockedParent(made[0]?.id ?? '') },
            { values: { entry: posted.id, amount: '2' }, guards: lockedParent(posted.id) },
          ]),
        )
      ).code,
    ).toBe('CONFLICT');
    // The first row went back with the second.
    expect(await repo.aggregate(ctx, line, { measure: 'count', filter: [] })).toBe(before);
    // And its number was not used up.
    expect((await repo.create(ctx, entry, { status: 'draft' }, { guards: numbering('IM-2026-') })).values['number']).toBe('IM-2026-0003');
  });
});
