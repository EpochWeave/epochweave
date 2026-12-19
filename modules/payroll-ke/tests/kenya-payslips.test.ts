/**
 * Hand-calculated Kenyan payslips. payroll-ke is installed from the development registry by the real
 * module host, which pulls in payroll; nothing here imports payroll's code.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestWorkspace } from '@ew/sdk/testing';
import type { LayerEntry } from '@ew/sdk';
import type { Payslip, PayrollService, PayslipRequest } from '@ew/contracts/payroll';
import { KENYA_2025_02, kenyaStatutoryRule } from '../src/rules/statutory';

/** "19,812.35" -> "1981235" (cents). */
function kes(text: string): string {
  const [whole = '0', frac = ''] = text.replace(/,/g, '').split('.');
  return (BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'))).toString();
}

function request(gross: string, periodEnd = '2026-11-30', extra: Partial<PayslipRequest> = {}): PayslipRequest {
  return { employeeId: 'e1', periodStart: `${periodEnd.slice(0, 8)}01`, periodEnd, currency: 'KES', basic: kes(gross), ...extra };
}

const line = (p: Payslip, code: string, kind = 'contribution'): string | undefined =>
  p.lines.find((l) => l.code === code && l.kind === kind)?.amount;

let payroll: PayrollService;

beforeAll(async () => {
  const ws = await createTestWorkspace({ install: ['payroll-ke'] });
  expect(ws.plan.modules.map((m) => m.key)).toEqual(['payroll', 'payroll-ke']);
  payroll = ws.service<PayrollService>('payroll');
});

describe('Kenyan payslips (rules from payroll-ke, arithmetic from the kernel)', () => {
  it('gross 100,000', () => {
    const p = payroll.computePayslip(request('100,000'));
    expect(line(p, 'NSSF_I')).toBe(kes('480'));
    expect(line(p, 'NSSF_II')).toBe(kes('3,840'));
    expect(line(p, 'SHIF')).toBe(kes('2,750'));
    expect(line(p, 'AHL')).toBe(kes('1,500'));
    expect(p.taxablePay).toBe(kes('91,430'));
    expect(p.taxBeforeRelief).toBe(kes('22,212.35'));
    expect(p.tax).toBe(kes('19,812.35'));
    expect(p.net).toBe(kes('71,617.65'));
    // Employer matches NSSF and the housing levy.
    expect(p.employerContributions).toBe(kes('5,820'));
    expect(p.rulesApplied).toEqual([
      { id: 'rule:payrollke.statutory.2025-02', effectiveFrom: '2025-02-01', definedBy: 'module:payroll-ke' },
    ]);
  });

  it.each([
    ['50,000', '44,875', '5,845.85', '39,029.15'],
    ['20,000', '17,950', '0', '17,950'],
    ['10,000', '8,950', '0', '8,950'],
    ['300,000', '282,930', '77,262.35', '205,667.65'],
  ])('gross %s', (gross, taxable, tax, net) => {
    const p = payroll.computePayslip(request(gross));
    expect(p.taxablePay).toBe(kes(taxable));
    expect(p.tax).toBe(kes(tax));
    expect(p.net).toBe(kes(net));
  });

  it('applies the SHIF minimum on low pay', () => {
    const p = payroll.computePayslip(request('10,000'));
    expect(line(p, 'SHIF')).toBe(kes('300'));
    expect(p.employeeContributions).toBe(kes('1,050'));
  });

  it('has no statutory rules before the first version', () => {
    const p = payroll.computePayslip(request('100,000', '2024-12-31'));
    expect(p.tax).toBe('0');
    expect(p.net).toBe(kes('100,000'));
    expect(p.rulesApplied).toEqual([]);
  });
});

describe('effective dates', () => {
  it('a future version changes payslips from its date only', async () => {
    const future = kenyaStatutoryRule('rule:custom.statutory.2027-01', '2027-01-01', { ...KENYA_2025_02, personalRelief: 300_000 });
    const ws = await createTestWorkspace({ install: ['payroll-ke'], tenantEntries: [future] });
    const svc = ws.service<PayrollService>('payroll');
    const december = svc.computePayslip(request('100,000', '2026-12-31'));
    const january = svc.computePayslip(request('100,000', '2027-01-31'));
    expect(december.tax).toBe(kes('19,812.35'));
    expect(december.rulesApplied[0]?.id).toBe('rule:payrollke.statutory.2025-02');
    expect(january.tax).toBe(kes('19,212.35'));
    expect(january.rulesApplied[0]?.id).toBe('rule:custom.statutory.2027-01');
  });
});

describe('tenant rules', () => {
  /** A company policy, written by the tenant as a decision table: housing allowance by grade. */
  const housingAllowance: LayerEntry = {
    op: 'define',
    id: 'rule:custom.housingAllowance',
    type: 'rule',
    props: {
      object: 'payroll.payslip',
      name: 'Housing allowance by grade',
      kind: 'parameters',
      on: 'compute',
      group: 'payroll.items',
      effectiveFrom: '2026-01-01',
      decision: {
        nodes: [
          { id: 'in', type: 'inputNode', name: 'Input' },
          {
            id: 't',
            type: 'decisionTableNode',
            name: 'Housing allowance',
            content: {
              hitPolicy: 'collect',
              outputPath: 'items',
              inputs: [{ id: 'g', name: 'Grade', field: 'attributes.grade' }],
              outputs: [
                { id: 'code', name: 'Code', field: 'code' },
                { id: 'name', name: 'Name', field: 'name' },
                { id: 'kind', name: 'Kind', field: 'kind' },
                { id: 'rateBp', name: 'Rate', field: 'rateBp' },
              ],
              rules: [
                { g: '[1..3]', code: '"HOUSING"', name: '"Housing allowance"', kind: '"earning"', rateBp: '1000' },
                { g: '>= 4', code: '"HOUSING"', name: '"Housing allowance"', kind: '"earning"', rateBp: '1500' },
              ],
            },
          },
          { id: 'out', type: 'outputNode', name: 'Output' },
        ],
        edges: [
          { id: 'e1', sourceId: 'in', targetId: 't' },
          { id: 'e2', sourceId: 't', targetId: 'out' },
        ],
      },
    },
  };

  it('a company allowance changes the payslip with no code change', async () => {
    const ws = await createTestWorkspace({ install: ['payroll-ke'], tenantEntries: [housingAllowance] });
    const p = ws.service<PayrollService>('payroll').computePayslip(request('80,000', '2026-11-30', { attributes: { grade: 4 } }));
    expect(line(p, 'HOUSING', 'earning')).toBe(kes('12,000'));
    expect(p.gross).toBe(kes('92,000'));
    expect(p.employeeContributions).toBe(kes('8,230'));
    expect(p.taxablePay).toBe(kes('83,770'));
    expect(p.tax).toBe(kes('17,514.35'));
    expect(p.net).toBe(kes('66,255.65'));
    expect(p.rulesApplied.map((r) => r.id)).toEqual(['rule:payrollke.statutory.2025-02', 'rule:custom.housingAllowance']);
  });

  it('a tenant can switch off the rule pack version and supply its own', async () => {
    const disable: LayerEntry = { op: 'patch', id: 'rule:payrollke.statutory.2025-02', props: { enabled: false } };
    const ws = await createTestWorkspace({ install: ['payroll-ke'], tenantEntries: [disable] });
    const p = ws.service<PayrollService>('payroll').computePayslip(request('100,000'));
    expect(p.tax).toBe('0');
  });
});
