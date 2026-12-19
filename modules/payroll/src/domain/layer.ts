import type { LayerEntry } from '@ew/sdk';

const field = (key: string, type: string, label: string, extra: Record<string, unknown> = {}): LayerEntry => ({
  op: 'define',
  id: `field:payroll.payslip.${key}`,
  type: 'field',
  props: { object: 'payroll.payslip', key, type, label, ...extra },
  ownership: { label: 'customizable' },
});

/** Metadata payroll contributes. Tenants add their own fields and rules on top. */
export const payrollLayer: LayerEntry[] = [
  {
    op: 'define',
    id: 'object:payroll.payslip',
    type: 'object',
    props: { key: 'payroll.payslip', labelSingular: 'Payslip', labelPlural: 'Payslips', icon: 'receipt', titleField: 'employee' },
  },
  field('employee', 'text', 'Employee', { required: true }),
  field('periodStart', 'date', 'Period start', { required: true }),
  field('periodEnd', 'date', 'Period end', { required: true }),
  field('gross', 'money', 'Gross pay', { readOnly: true }),
  field('taxablePay', 'money', 'Taxable pay', { readOnly: true }),
  field('tax', 'money', 'Tax', { readOnly: true }),
  field('net', 'money', 'Net pay', { readOnly: true }),
  field('lines', 'json', 'Lines', { readOnly: true }),
  {
    op: 'define',
    id: 'view:payroll.payslips',
    type: 'view',
    props: {
      object: 'payroll.payslip',
      name: 'Payslips',
      kind: 'table',
      elements: [
        { id: 'employee', field: 'employee' },
        { id: 'periodEnd', field: 'periodEnd' },
        { id: 'gross', field: 'gross' },
        { id: 'tax', field: 'tax' },
        { id: 'net', field: 'net' },
      ],
      sort: [{ field: 'periodEnd', direction: 'desc' }],
    },
  },
];
