import { describe, expect, it } from 'vitest';
import type { FieldProps, ObjectProps } from '@ew/shared/contracts';
import { desiredTables, planDdl, StorageError } from '../../src';

const order: ObjectProps = { key: 'shop.order', labelSingular: 'Order', labelPlural: 'Orders' };
const fields: FieldProps[] = [
  { object: 'shop.order', key: 'customerName', type: 'text', label: 'Customer', unique: true },
  { object: 'shop.order', key: 'total', type: 'money', label: 'Total' },
];

describe('storage from metadata', () => {
  it('maps objects and fields to tables and columns', () => {
    const [t] = desiredTables([order], fields);
    expect(t?.table).toBe('shop__order');
    expect(t?.columns.map((c) => [c.column, c.sqlType, c.companion?.column])).toEqual([
      ['customer_name', 'text', undefined],
      ['total', 'numeric', 'total_currency'],
    ]);
  });

  it('refuses fields that collide with system columns', () => {
    expect(() => desiredTables([order], [{ object: 'shop.order', key: 'version', type: 'text', label: 'V' }])).toThrow(StorageError);
  });

  it('plans a new table with row-level security and a unique index', () => {
    const plan = planDdl('t_x', desiredTables([order], fields), []);
    expect(plan.steps.map((s) => s.description)).toEqual([
      'create table for shop.order',
      'protect shop.order with row-level security',
      'order shop.order',
      'add shop.order.customerName',
      'make shop.order.customerName unique',
      'add shop.order.total',
      'add shop.order.total',
    ]);
    expect(plan.steps.every((s) => !s.destructive)).toBe(true);
  });

  it('gives a relation an index once, so linked records are found without reading the whole table', () => {
    const line: ObjectProps = { key: 'shop.line', labelSingular: 'Line', labelPlural: 'Lines' };
    const link: FieldProps = { object: 'shop.line', key: 'order', type: 'relation', label: 'Order', target: 'shop.order' };
    const desired = desiredTables([line], [link]);
    const fresh = planDdl('t_x', desired, []).steps.map((s) => s.description);
    expect(fresh).toContain('index shop.line.order');
    const columns = [
      { column: 'id', sqlType: 'uuid' },
      { column: 'order', sqlType: 'uuid' },
    ];
    const older = { table: 'shop__line', columns, uniqueColumns: [], indexedColumns: [], orders: ['created_at,id'] };
    expect(planDdl('t_x', desired, [older]).steps.map((s) => s.description)).toEqual(['index shop.line.order']);
    expect(planDdl('t_x', desired, [{ ...older, indexedColumns: ['order'] }]).steps).toEqual([]);
  });

  it('gives every table the order of its lists, and its dates, once', () => {
    const due: FieldProps = { object: 'shop.order', key: 'due', type: 'date', label: 'Due' };
    const whose: FieldProps = { object: 'shop.order', key: 'seller', type: 'person', label: 'Seller' };
    const desired = desiredTables([order], [due, whose]);
    const indexes = planDdl('t_x', desired, []).steps.flatMap((s) => (s.sql.startsWith('CREATE INDEX') ? [s.sql] : []));
    expect(indexes).toEqual([
      'CREATE INDEX ON "t_x"."shop__order" ("created_at", "id") WHERE deleted_at IS NULL',
      'CREATE INDEX ON "t_x"."shop__order" ("due", "created_at", "id") WHERE deleted_at IS NULL',
      'CREATE INDEX ON "t_x"."shop__order" ("due" DESC NULLS LAST, "created_at", "id") WHERE deleted_at IS NULL',
      'CREATE INDEX ON "t_x"."shop__order" ("seller") WHERE "seller" IS NOT NULL',
    ]);
    const made = {
      table: 'shop__order',
      columns: [
        { column: 'due', sqlType: 'date' },
        { column: 'seller', sqlType: 'uuid' },
      ],
      uniqueColumns: [],
      indexedColumns: ['seller'],
      orders: ['created_at,id', 'due,created_at,id', 'due desc,created_at,id'],
    };
    expect(planDdl('t_x', desired, [made]).steps).toEqual([]);
  });

  it('marks drops destructive and blocks type changes', () => {
    const actual = [
      {
        table: 'shop__order',
        columns: [
          { column: 'id', sqlType: 'uuid' },
          { column: 'customer_name', sqlType: 'integer' },
          { column: 'old', sqlType: 'text' },
        ],
        uniqueColumns: [],
        indexedColumns: [],
        orders: ['created_at,id'],
      },
    ];
    const plan = planDdl('t_x', desiredTables([order], fields.slice(0, 1)), actual);
    expect(plan.blocked).toEqual(['shop.order.customerName: stored as integer, metadata asks for text; this needs a data migration']);
    expect(plan.steps.filter((s) => s.destructive).map((s) => s.description)).toEqual(['drop column shop__order.old']);
  });

  it("archives a module's tables when it goes, restores them when it returns, and drops the workspace's own", () => {
    const cols = [
      { column: 'id', sqlType: 'uuid' },
      { column: 'customer_name', sqlType: 'text' },
    ];
    const gone = planDdl(
      't_x',
      [],
      [
        { table: 'shop__order', columns: cols, uniqueColumns: [], indexedColumns: [], orders: ['created_at,id'] },
        { table: 'shop__order__arch1', columns: cols, uniqueColumns: [], indexedColumns: [], orders: ['created_at,id'] },
        { table: 'custom__note', columns: cols, uniqueColumns: [], indexedColumns: [], orders: ['created_at,id'] },
      ],
    );
    expect(gone.steps.map((x) => [x.sql, x.destructive])).toEqual([
      ['ALTER TABLE "t_x"."shop__order" RENAME TO "shop__order__arch2"', false],
      ['DROP TABLE "t_x"."custom__note"', true],
    ]);
    const back = planDdl('t_x', desiredTables([order], fields), [
      { table: 'shop__order__arch1', columns: cols, uniqueColumns: [], indexedColumns: [], orders: ['created_at,id'] },
      { table: 'shop__order__arch2', columns: cols, uniqueColumns: ['customer_name'], indexedColumns: [], orders: ['created_at,id'] },
    ]);
    expect(back.steps.map((x) => x.description)).toEqual(['restore archived shop.order', 'add shop.order.total', 'add shop.order.total']);
    expect(back.steps[0]?.sql).toBe('ALTER TABLE "t_x"."shop__order__arch2" RENAME TO "shop__order"');
  });
});
