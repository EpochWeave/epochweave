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
      'add shop.order.customerName',
      'make shop.order.customerName unique',
      'add shop.order.total',
      'add shop.order.total',
    ]);
    expect(plan.steps.every((s) => !s.destructive)).toBe(true);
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
        { table: 'shop__order', columns: cols, uniqueColumns: [] },
        { table: 'shop__order__arch1', columns: cols, uniqueColumns: [] },
        { table: 'custom__note', columns: cols, uniqueColumns: [] },
      ],
    );
    expect(gone.steps.map((x) => [x.sql, x.destructive])).toEqual([
      ['ALTER TABLE "t_x"."shop__order" RENAME TO "shop__order__arch2"', false],
      ['DROP TABLE "t_x"."custom__note"', true],
    ]);
    const back = planDdl('t_x', desiredTables([order], fields), [
      { table: 'shop__order__arch1', columns: cols, uniqueColumns: [] },
      { table: 'shop__order__arch2', columns: cols, uniqueColumns: ['customer_name'] },
    ]);
    expect(back.steps.map((x) => x.description)).toEqual(['restore archived shop.order', 'add shop.order.total', 'add shop.order.total']);
    expect(back.steps[0]?.sql).toBe('ALTER TABLE "t_x"."shop__order__arch2" RENAME TO "shop__order"');
  });
});
