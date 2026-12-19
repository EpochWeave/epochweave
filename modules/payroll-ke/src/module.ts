import { defineModule } from '@ew/sdk';
import { KENYA_2025_02, kenyaStatutoryRule } from './rules/statutory';

/**
 * Kenyan payroll rule pack. Data only: decision models for group payroll.statutory, read by the
 * country-neutral payroll module. No server code, so it would be installable at partner tier too.
 */
export default defineModule({
  manifest: {
    key: 'payroll-ke',
    name: 'Payroll: Kenya statutory rules',
    version: '1.0.0',
    tier: 'official',
    description: 'PAYE bands, NSSF, SHIF, Affordable Housing Levy and personal relief as effective-dated decision models.',
    publisher: 'EpochWeave',
    requires: { payroll: '^1.0.0' },
  },
  layer: [kenyaStatutoryRule('rule:payrollke.statutory.2025-02', '2025-02-01', KENYA_2025_02)],
});
