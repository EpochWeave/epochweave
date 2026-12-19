import { defineModule } from '@ew/sdk';
import type { PayrollService } from '@ew/contracts/payroll';
import { PAYROLL_CONTRACT } from '@ew/contracts/payroll';
import { computePayslip } from './application/compute-payslip';
import { payrollLayer } from './domain/layer';

/**
 * Payroll (official module). Country-neutral: it knows the order of a payslip calculation, not any
 * country's rates. Statutory rules come from a rule pack (e.g. payroll-ke) or the tenant; company
 * allowances and deductions are tenant rules in group payroll.items.
 */
export default defineModule<PayrollService>({
  manifest: {
    key: 'payroll',
    name: 'Payroll',
    version: '1.0.0',
    tier: 'official',
    description: 'Payslips from decision models: statutory rules and company allowances are data; the arithmetic is the kernel.',
    publisher: 'EpochWeave',
    provides: [PAYROLL_CONTRACT],
  },
  layer: payrollLayer,
  server: (ctx) => ({ computePayslip: (request) => computePayslip(ctx, request) }),
});
