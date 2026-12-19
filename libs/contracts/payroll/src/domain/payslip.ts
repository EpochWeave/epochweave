/**
 * Payroll contract (payroll@1). Shared by the payroll module, modules that build on it (country
 * rule packs, ledger posting) and the platform. Amounts are integer minor units as strings.
 * No country appears here: statutory rules are data installed by rule-pack modules or the tenant.
 */

/** Integer minor units as a decimal string, e.g. "10000000" = 100,000.00. */
export type MinorUnits = string;

export interface PayslipLineInput {
  code: string;
  name?: string;
  amount: MinorUnits;
  /** Earnings: counts towards taxable pay (default true). */
  taxable?: boolean;
}

export interface PayslipRequest {
  employeeId: string;
  /** Pay period, inclusive ISO dates. Rules in force on `periodEnd` apply. */
  periodStart: string;
  periodEnd: string;
  currency: string;
  basic: MinorUnits;
  /** One-off earnings entered for the period (overtime, bonus, ...). */
  earnings?: PayslipLineInput[];
  /** One-off deductions entered for the period (loan repayment, advance, ...). */
  deductions?: PayslipLineInput[];
  /** Employee attributes rules may read (grade, department, ...). User-defined, so open-ended. */
  attributes?: Record<string, string | number | boolean | null>;
}

export type PayslipLineKind = 'earning' | 'contribution' | 'tax' | 'relief' | 'deduction' | 'employerContribution';

export interface PayslipLine {
  kind: PayslipLineKind;
  code: string;
  name: string;
  amount: MinorUnits;
  /** Base the amount was calculated on, when it is a percentage. */
  base?: MinorUnits;
  /** Rule component that produced the line ("input" for entered lines). */
  source: string;
}

export interface Payslip {
  employeeId: string;
  periodStart: string;
  periodEnd: string;
  currency: string;
  lines: PayslipLine[];
  gross: MinorUnits;
  taxablePay: MinorUnits;
  /** Tax before reliefs. */
  taxBeforeRelief: MinorUnits;
  tax: MinorUnits;
  employeeContributions: MinorUnits;
  otherDeductions: MinorUnits;
  net: MinorUnits;
  employerContributions: MinorUnits;
  /** Rule components that were in force and used, with their effective dates. */
  rulesApplied: { id: string; effectiveFrom: string | undefined; definedBy: string }[];
}

/** The service the payroll module exposes to the platform and to modules that require payroll. */
export interface PayrollService {
  computePayslip(request: PayslipRequest): Payslip;
}

export const PAYROLL_CONTRACT = 'payroll@1';
/** Rule groups the payroll module reads. Rule packs and tenants contribute decision models to them. */
export const PAYROLL_RULE_GROUPS = {
  /** One version in force at a time: bands, contributions, reliefs, rounding. */
  statutory: 'payroll.statutory',
  /** Any number in force: allowances and deductions (company policy, union dues, ...). */
  items: 'payroll.items',
} as const;
