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
});
