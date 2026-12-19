/**
 * The payroll module has no country in it. These tests install it alone and give the workspace its
 * own statutory rules for an imaginary country (currency XTS), as any tenant could.
 */
import { describe, expect, it } from 'vitest';
import { createTestWorkspace } from '@ew/sdk/testing';
import { parallelDecision, type LayerEntry } from '@ew/sdk';
import type { PayrollService, PayslipRequest } from '@ew/contracts/payroll';

const rule = (id: string, group: string, decision: Record<string, unknown>, effectiveFrom = '2020-01-01'): LayerEntry => ({
  op: 'define',
  id,
  type: 'rule',
  props: { object: 'payroll.payslip', name: id, kind: 'parameters', on: 'compute', group, effectiveFrom, decision },
});

const statutory = rule(
  'rule:custom.statutory',
  'payroll.statutory',
  parallelDecision([
    {
      kind: 'table',
      name: 'Bands',
      hitPolicy: 'collect',
      outputPath: 'bands',
      inputs: [],
      outputs: [
        { id: 'upTo', name: 'upTo', field: 'upTo' },
        { id: 'rateBp', name: 'rateBp', field: 'rateBp' },
      ],
      rows: [{ upTo: '100000', rateBp: '0' }, { rateBp: '2000' }],
    },
    {
      kind: 'table',
      name: 'Contributions',
      hitPolicy: 'collect',
      outputPath: 'contributions',
      inputs: [],
      outputs: ['code', 'name', 'rateBp', 'baseCeiling', 'deductible', 'employerRateBp'].map((f) => ({ id: f, name: f, field: f })),
      rows: [{ code: '"PENSION"', name: '"Pension"', rateBp: '500', baseCeiling: '400000', deductible: 'true', employerRateBp: '1000' }],
    },
    {
      kind: 'table',
      name: 'Reliefs',
      hitPolicy: 'collect',
      outputPath: 'reliefs',
      inputs: [],
      outputs: ['code', 'name', 'amount'].map((f) => ({ id: f, name: f, field: f })),
      rows: [{ code: '"BASIC_RELIEF"', name: '"Basic relief"', amount: '5000' }],
    },
    { kind: 'expressions', name: 'Rounding', outputPath: 'rounding', expressions: [{ key: 'mode', value: '"halfEven"' }] },
  ]),
);

const items = rule(
  'rule:custom.items',
  'payroll.items',
  parallelDecision([
    {
      kind: 'expressions',
      name: 'Items',
      expressions: [
        {
          key: 'items',
          value:
            '[{code: "MEALS", name: "Meal allowance", kind: "earning", amount: 20000, taxable: false}, {code: "UNION", name: "Union dues", kind: "deduction", rateBp: 100, of: "gross"}, {code: "SAVINGS", name: "Retirement savings", kind: "deduction", amount: 10000, preTax: true}]',
        },
      ],
    },
  ]),
);

const req = (basic: string, extra: Partial<PayslipRequest> = {}): PayslipRequest => ({
  employeeId: 'e1',
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
  currency: 'XTS',
  basic,
  ...extra,
});

describe('payroll (country-neutral)', () => {
  it('without statutory rules, net pay equals gross pay', async () => {
    const ws = await createTestWorkspace({ install: ['payroll'] });
    const p = ws.service<PayrollService>('payroll').computePayslip(req('500000'));
    expect(ws.plan.modules.map((m) => m.key)).toEqual(['payroll']);
    expect(p).toMatchObject({ gross: '500000', tax: '0', net: '500000', employeeContributions: '0' });
  });

  it('computes with the tenant’s own statutory rules and items', async () => {
    const ws = await createTestWorkspace({ install: ['payroll'], tenantEntries: [statutory, items] });
    const p = ws.service<PayrollService>('payroll').computePayslip(req('500000', { earnings: [{ code: 'OT', amount: '30000' }] }));
    // gross = 500000 + 30000 overtime + 20000 meals = 550000
    expect(p.gross).toBe('550000');
    // pension 5% of min(550000, 400000) = 20000; employer 10% = 40000
    expect(p.employeeContributions).toBe('20000');
    expect(p.employerContributions).toBe('40000');
    // taxable = 550000 - 20000 meals (non-taxable) - 20000 pension - 10000 pre-tax savings = 500000
    expect(p.taxablePay).toBe('500000');
    // tax = 20% of (500000 - 100000) = 80000, less relief 5000
    expect(p.taxBeforeRelief).toBe('80000');
    expect(p.tax).toBe('75000');
    // deductions: union 1% of gross = 5500, savings 10000
    expect(p.otherDeductions).toBe('15500');
    expect(p.net).toBe((550000 - 20000 - 75000 - 15500).toString());
  });

  it('reliefs never take tax below zero', async () => {
    const ws = await createTestWorkspace({ install: ['payroll'], tenantEntries: [statutory] });
    const p = ws.service<PayrollService>('payroll').computePayslip(req('110000'));
    // taxable = 110000 - 5500 pension = 104500; tax before relief = 20% of 4500 = 900; relief 5000 floors at 0
    expect(BigInt(p.taxBeforeRelief)).toBeLessThan(5000n);
    expect(p.tax).toBe('0');
    expect(p.lines.find((l) => l.kind === 'relief')?.amount).toBe(p.taxBeforeRelief);
  });

  it('names the rule when a decision model returns the wrong shape', async () => {
    const bad = rule(
      'rule:custom.bad',
      'payroll.items',
      parallelDecision([{ kind: 'expressions', name: 'x', expressions: [{ key: 'items', value: '[{code: "X"}]' }] }]),
    );
    const ws = await createTestWorkspace({ install: ['payroll'], tenantEntries: [bad] });
    expect(() => ws.service<PayrollService>('payroll').computePayslip(req('1000'))).toThrow(/rule:custom\.bad/);
  });

  it('rejects malformed requests', async () => {
    const ws = await createTestWorkspace({ install: ['payroll'] });
    const svc = ws.service<PayrollService>('payroll');
    expect(() => svc.computePayslip(req('12.50'))).toThrow(/minor units/);
    expect(() => svc.computePayslip(req('1000', { periodStart: '2026-12-01' }))).toThrow(/pay period/);
  });
});
