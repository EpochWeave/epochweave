import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor, FieldProps, ObjectProps } from '@ew/shared/contracts';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { DomainError } from '@ew/shared/utils';
import { desiredTables, RecordRepository, syncSchema, type ObjectModel, type RecordJson } from '../../src';

// Spec: docs/specs/WP-07-restore-and-paging.md
const A = '00000000-0000-7000-8000-0000000007a1';
const B = '00000000-0000-7000-8000-0000000007b1';
const me: Actor = { type: 'user', id: '00000000-0000-7000-8000-0000000007c1' };
const other: Actor = { type: 'user', id: '00000000-0000-7000-8000-0000000007c2' };

const item: ObjectProps = { key: 'wp.item', labelSingular: 'Item', labelPlural: 'Items' };
const fields: FieldProps[] = [
  { object: 'wp.item', key: 'code', type: 'text', label: 'Code', required: true, unique: true },
  { object: 'wp.item', key: 'name', type: 'text', label: 'Name' },
  { object: 'wp.item', key: 'qty', type: 'integer', label: 'Quantity' },
  { object: 'wp.item', key: 'price', type: 'money', label: 'Price' },
  { object: 'wp.item', key: 'due', type: 'date', label: 'Due' },
];
const [table] = desiredTables([item], fields);
if (!table) throw new Error('no table');
const model: ObjectModel = { object: item, fields, table };

let t: TestDatabase;
let repo: RecordRepository;
const ctx = { tenantId: A, actor: me };

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
  return 'OK';
}

async function events(type: string, id: string): Promise<number> {
  return t.db.withTenant(A, async (c) =>
    Number(
      (await c.query<{ n: string }>(`SELECT count(*) AS n FROM ew.outbox WHERE type = $1 AND payload->>'id' = $2`, [type, id])).rows[0]?.n,
    ),
  );
}

beforeAll(async () => {
  t = await createTestDatabase();
  for (const id of [A, B]) {
    await t.db.provisionTenant(id, id);
    await syncSchema(t.owner, id, [table]);
  }
  repo = new RecordRepository(t.db);
});
afterAll(async () => {
  await t.drop();
});

describe('restoring deleted records', () => {
  it('lists deleted records newest first with who deleted them, within the reader’s scope', async () => {
    const a = await repo.create(ctx, model, { code: 'R-1', name: 'First' });
    const b = await repo.create(ctx, model, { code: 'R-2', name: 'Second' });
    await repo.delete(ctx, model, a.id, a.version);
    await repo.delete({ tenantId: A, actor: other }, model, b.id, b.version);

    const page = await repo.deleted(ctx, model, {});
    expect(page.records.map((d) => d.record.values['code'])).toEqual(['R-2', 'R-1']);
    expect(page.records[0]?.deletedBy).toEqual(other);
    expect(page.records[0]?.deletedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(page.records[0]?.record.version).toBe(b.version + 1);
    // A reader limited to one record sees only that one; another workspace sees none.
    expect((await repo.deleted(ctx, model, { restrict: { ids: [a.id] } })).records.map((d) => d.record.id)).toEqual([a.id]);
    expect((await repo.deleted({ tenantId: B, actor: me }, model, {})).records).toEqual([]);
  });

  it('brings a record back with a new version, a restore audit entry and one restored event', async () => {
    const r = await repo.create(ctx, model, { code: 'R-3', name: 'Third', qty: 4 });
    await repo.delete(ctx, model, r.id, r.version);
    expect(await repo.get(ctx, model, r.id)).toBeUndefined();

    const back = await repo.restore(ctx, model, r.id, r.version + 1);
    expect(back.version).toBe(r.version + 2);
    expect(back.values).toMatchObject({ code: 'R-3', name: 'Third', qty: '4' });
    expect((await repo.get(ctx, model, r.id))?.values['name']).toBe('Third');
    expect((await repo.list(ctx, model, { filter: [{ field: 'code', op: 'eq', value: 'R-3' }] })).records).toHaveLength(1);
    expect((await repo.deleted(ctx, model, {})).records.some((d) => d.record.id === r.id)).toBe(false);

    const audit = await t.db.withTenant(
      A,
      async (c) =>
        (
          await c.query<{ action: string; before: unknown; after: { name: string } }>(
            `SELECT action, before, after FROM ew.audit_log WHERE record_id = $1 ORDER BY at, action`,
            [r.id],
          )
        ).rows,
    );
    expect(audit.map((x) => x.action)).toEqual(['create', 'delete', 'restore']);
    expect(audit[2]?.before).toBeNull();
    expect(audit[2]?.after.name).toBe('Third');
    expect(await events('record.restored', r.id)).toBe(1);
  });

  it('refuses a stale version, a live record or a missing one, and changes nothing', async () => {
    const r = await repo.create(ctx, model, { code: 'R-4' });
    expect(await code(repo.restore(ctx, model, r.id, r.version))).toBe('NOT_FOUND');
    await repo.delete(ctx, model, r.id, r.version);
    expect(await code(repo.restore(ctx, model, r.id, r.version))).toBe('VERSION_CONFLICT');
    expect(await code(repo.restore(ctx, model, '00000000-0000-7000-8000-0000000007ff', 1))).toBe('NOT_FOUND');
    expect((await repo.deleted(ctx, model, {})).records.some((d) => d.record.id === r.id)).toBe(true);
    expect(await events('record.restored', r.id)).toBe(0);
  });

  it('refuses to restore when another live record took a unique value meanwhile', async () => {
    const old = await repo.create(ctx, model, { code: 'R-5', name: 'Old' });
    await repo.delete(ctx, model, old.id, old.version);
    await repo.create(ctx, model, { code: 'R-5', name: 'New' });
    const e = await repo.restore(ctx, model, old.id, old.version + 1).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DomainError);
    expect((e as DomainError).code).toBe('CONFLICT');
    expect((e as DomainError).message).toContain('Code');
    expect((await repo.deleted(ctx, model, {})).records.some((d) => d.record.id === old.id)).toBe(true);
  });

  it('cannot be listed or restored from another workspace', async () => {
    const r = await repo.create(ctx, model, { code: 'R-6' });
    await repo.delete(ctx, model, r.id, r.version);
    expect(await code(repo.restore({ tenantId: B, actor: me }, model, r.id, r.version + 1))).toBe('NOT_FOUND');
    expect((await repo.deleted(ctx, model, {})).records.some((d) => d.record.id === r.id)).toBe(true);
  });
});

describe('keyset paging', () => {
  const C = '00000000-0000-7000-8000-0000000007d1';
  const ctxC = { tenantId: C, actor: me };
  const all: RecordJson[] = [];

  beforeAll(async () => {
    await t.db.provisionTenant(C, C);
    await syncSchema(t.owner, C, [table]);
    // 1,000 records with repeated values and empty ones, so ties and NULLs are exercised.
    for (let i = 0; i < 1000; i++) {
      all.push(
        await repo.create(ctxC, model, {
          code: `K-${String(i).padStart(4, '0')}`,
          ...(i % 7 === 0 ? {} : { name: ['Amani', 'Baraka', 'Chui', 'Duma'][i % 4] }),
          ...(i % 5 === 0 ? {} : { qty: i % 13 }),
          ...(i % 3 === 0 ? {} : { price: { amount: String((i % 17) * 25) + '.50', currency: 'KES' } }),
          ...(i % 11 === 0 ? {} : { due: `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}` }),
        }),
      );
    }
  }, 120_000);

  const walk = async (q: Parameters<typeof repo.list>[2]): Promise<RecordJson[]> => {
    const out: RecordJson[] = [];
    let after: string | undefined;
    for (let pages = 0; pages < 100; pages++) {
      const page = await repo.list(ctxC, model, { ...q, limit: 37, ...(after !== undefined ? { after } : {}) });
      out.push(...page.records);
      if (page.next === undefined) return out;
      after = page.next;
    }
    throw new Error('paging did not end');
  };

  const sorts: { field: string; direction: 'asc' | 'desc' }[][] = [
    [],
    [{ field: 'name', direction: 'asc' }],
    [{ field: 'name', direction: 'desc' }],
    [{ field: 'qty', direction: 'desc' }],
    [{ field: 'price', direction: 'asc' }],
    [
      { field: 'due', direction: 'asc' },
      { field: 'name', direction: 'desc' },
    ],
  ];

  it.each(sorts.map((s) => [s.map((x) => `${x.field} ${x.direction}`).join(', ') || 'default order', s] as const))(
    'returns every record exactly once, in order, sorted by %s',
    async (_name, sort) => {
      const paged = await walk(sort.length > 0 ? { sort } : {});
      const once = await repo.list(ctxC, model, { ...(sort.length > 0 ? { sort } : {}), limit: 500 });
      const rest = await repo.list(ctxC, model, { ...(sort.length > 0 ? { sort } : {}), limit: 500, after: once.next ?? '' });
      expect(paged).toHaveLength(1000);
      expect(new Set(paged.map((r) => r.id)).size).toBe(1000);
      expect(paged.map((r) => r.id)).toEqual([...once.records, ...rest.records].map((r) => r.id));
    },
    60_000,
  );

  it('neither skips nor repeats when records are added between pages', async () => {
    const sort = [{ field: 'code', direction: 'asc' as const }];
    const first = await repo.list(ctxC, model, { sort, limit: 100 });
    // Added before the cursor: never shown on later pages. Added after it: shown once.
    await repo.create(ctxC, model, { code: 'K-0000a' });
    await repo.create(ctxC, model, { code: 'K-9999' });
    const later: RecordJson[] = [];
    let after = first.next;
    while (after !== undefined) {
      const page = await repo.list(ctxC, model, { sort, limit: 100, after });
      later.push(...page.records);
      after = page.next;
    }
    const codes = [...first.records, ...later].map((r) => (typeof r.values['code'] === 'string' ? r.values['code'] : ''));
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).not.toContain('K-0000a');
    expect(codes.at(-1)).toBe('K-9999');
    expect(codes.filter((c) => /^K-\d{4}$/.test(c) && c !== 'K-9999')).toHaveLength(1000);
  }, 60_000);

  it('still accepts an old offset cursor, and refuses a cursor from another sort', async () => {
    const legacy = Buffer.from('37').toString('base64url');
    const page = await repo.list(ctxC, model, { limit: 5, after: legacy });
    const plain = await repo.list(ctxC, model, { limit: 42 });
    expect(page.records.map((r) => r.id)).toEqual(plain.records.slice(37, 42).map((r) => r.id));

    const byName = await repo.list(ctxC, model, { sort: [{ field: 'name', direction: 'asc' }], limit: 10 });
    expect(await code(repo.list(ctxC, model, { sort: [{ field: 'qty', direction: 'asc' }], limit: 10, after: byName.next ?? '' }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(repo.list(ctxC, model, { limit: 10, after: 'k.not-json' }))).toBe('VALIDATION_FAILED');
  });
});
