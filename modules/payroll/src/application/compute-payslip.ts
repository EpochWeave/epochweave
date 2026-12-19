import type { ModuleContext, Rounding } from '@ew/sdk';
import { PAYROLL_RULE_GROUPS, type Payslip, type PayslipLine, type PayslipRequest } from '@ew/contracts/payroll';
import { itemsOutputSchema, parseRuleOutput, statutorySchema, type Statutory } from '../domain/parameters';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const INT = /^-?\d+$/;

function toMinor(label: string, value: string): bigint {
  if (!INT.test(value)) throw new Error(`${label} must be an integer amount in minor units, got "${value}"`);
  return BigInt(value);
}

function kernelRounding(r: Statutory['rounding']): Rounding {
  return { mode: r.mode, ...(r.increment !== undefined ? { increment: r.increment.toString() } : {}) };
}

const sum = (xs: readonly bigint[]): bigint => xs.reduce((a, b) => a + b, 0n);

/**
 * Compute a payslip. The module holds the order of the calculation and nothing country-specific:
 * - rates, bands, caps, reliefs and rounding come from the payroll.statutory decision model in
 *   force on the period end (installed by a rule-pack module, or written by the tenant);
 * - allowances and deductions come from every payroll.items decision model in force;
 * - the arithmetic is done by generic kernel building blocks.
 * Recalculating an old period uses the rules that were in force then.
 */
export function computePayslip(ctx: ModuleContext, req: PayslipRequest): Payslip {
  if (!ISO_DATE.test(req.periodStart) || !ISO_DATE.test(req.periodEnd) || req.periodStart > req.periodEnd) {
    throw new Error(`Invalid pay period ${req.periodStart}..${req.periodEnd}`);
  }
  const date = req.periodEnd;
  const basic = toMinor('basic', req.basic);
  if (basic < 0n) throw new Error('basic must not be negative');
  const attributes = req.attributes ?? {};
  const ruleInput = { periodStart: req.periodStart, periodEnd: req.periodEnd, currency: req.currency, basic: Number(basic), attributes };
  const lines: PayslipLine[] = [];
  const rulesApplied: Payslip['rulesApplied'] = [];

  const statutoryRule = ctx.rules.versionInForce(PAYROLL_RULE_GROUPS.statutory, date);
  let statutory: Statutory = statutorySchema.parse({});
  if (statutoryRule) {
    statutory = parseRuleOutput(statutoryRule.id, statutorySchema, statutoryRule.evaluate(ruleInput));
    rulesApplied.push({ id: statutoryRule.id, effectiveFrom: statutoryRule.effectiveFrom, definedBy: statutoryRule.definedBy });
  }
  const rounding = kernelRounding(statutory.rounding);
  const percent = (
    amount: bigint,
    rateBp: number,
    caps: {
      baseFloor?: bigint | undefined;
      baseCeiling?: bigint | undefined;
      minimum?: bigint | undefined;
      maximum?: bigint | undefined;
    } = {},
  ): { base: bigint; amount: bigint } => {
    const input = {
      amount: amount.toString(),
      rateBp,
      rounding,
      ...(caps.baseFloor !== undefined ? { baseFloor: caps.baseFloor.toString() } : {}),
      ...(caps.baseCeiling !== undefined ? { baseCeiling: caps.baseCeiling.toString() } : {}),
      ...(caps.minimum !== undefined ? { minimum: caps.minimum.toString() } : {}),
      ...(caps.maximum !== undefined ? { maximum: caps.maximum.toString() } : {}),
    };
    const r = ctx.kernel.call('percentage.capped', input);
    return { base: BigInt(r.base), amount: BigInt(r.amount) };
  };

  // Earnings: basic, entered earnings, then rule-defined earnings.
  lines.push({ kind: 'earning', code: 'BASIC', name: 'Basic pay', amount: basic.toString(), source: 'input' });
  const nonTaxable: bigint[] = [];
  for (const e of req.earnings ?? []) {
    const amount = toMinor(`earning ${e.code}`, e.amount);
    lines.push({ kind: 'earning', code: e.code, name: e.name ?? e.code, amount: amount.toString(), source: 'input' });
    if (e.taxable === false) nonTaxable.push(amount);
  }
  const itemRules = ctx.rules.inForce(PAYROLL_RULE_GROUPS.items, date);
  const ruleDeductions: { rule: string; item: ReturnType<typeof itemsOutputSchema.parse>['items'][number] }[] = [];
  for (const rule of itemRules) {
    const { items } = parseRuleOutput(rule.id, itemsOutputSchema, rule.evaluate(ruleInput));
    if (items.length > 0) rulesApplied.push({ id: rule.id, effectiveFrom: rule.effectiveFrom, definedBy: rule.definedBy });
    for (const item of items) {
      if (item.kind === 'deduction') {
        ruleDeductions.push({ rule: rule.id, item });
        continue;
      }
      const r = item.rateBp !== undefined ? percent(basic, item.rateBp) : { base: undefined, amount: item.amount ?? 0n };
      lines.push({
        kind: 'earning',
        code: item.code,
        name: item.name,
        amount: r.amount.toString(),
        ...(r.base !== undefined ? { base: r.base.toString() } : {}),
        source: rule.id,
      });
      if (!item.taxable) nonTaxable.push(r.amount);
    }
  }
  const gross = sum(lines.filter((l) => l.kind === 'earning').map((l) => BigInt(l.amount)));

  // Contributions (employee and employer shares).
  const deductibleContributions: bigint[] = [];
  const employerShares: bigint[] = [];
  for (const c of statutory.contributions) {
    const base = c.base === 'basic' ? basic : gross;
    const caps = { baseFloor: c.baseFloor, baseCeiling: c.baseCeiling, minimum: c.minimum, maximum: c.maximum };
    const r = percent(base, c.rateBp, caps);
    lines.push({
      kind: 'contribution',
      code: c.code,
      name: c.name,
      amount: r.amount.toString(),
      base: r.base.toString(),
      source: statutoryRule?.id ?? 'none',
    });
    if (c.deductible) deductibleContributions.push(r.amount);
    if (c.employerRateBp !== undefined) {
      const e = percent(base, c.employerRateBp, caps);
      lines.push({
        kind: 'employerContribution',
        code: c.code,
        name: c.name,
        amount: e.amount.toString(),
        base: e.base.toString(),
        source: statutoryRule?.id ?? 'none',
      });
      employerShares.push(e.amount);
    }
  }

  // Deductions: entered, then rule-defined.
  const preTax: bigint[] = [];
  for (const d of req.deductions ?? []) {
    const amount = toMinor(`deduction ${d.code}`, d.amount);
    lines.push({ kind: 'deduction', code: d.code, name: d.name ?? d.code, amount: amount.toString(), source: 'input' });
  }
  for (const { rule, item } of ruleDeductions) {
    const r =
      item.rateBp !== undefined
        ? percent(item.of === 'gross' ? gross : basic, item.rateBp)
        : { base: undefined, amount: item.amount ?? 0n };
    lines.push({
      kind: 'deduction',
      code: item.code,
      name: item.name,
      amount: r.amount.toString(),
      ...(r.base !== undefined ? { base: r.base.toString() } : {}),
      source: rule,
    });
    if (item.preTax) preTax.push(r.amount);
  }

  // Tax: progressive bands on taxable pay, then reliefs in order (never below zero).
  let taxable = gross - sum(nonTaxable) - sum(deductibleContributions) - sum(preTax);
  if (taxable < 0n) taxable = 0n;
  let taxBeforeRelief = 0n;
  let tax = 0n;
  if (statutory.bands.length > 0) {
    const bands = statutory.bands.map((b) => ({ rateBp: b.rateBp, ...(b.upTo !== undefined ? { upTo: b.upTo.toString() } : {}) }));
    taxBeforeRelief = BigInt(ctx.kernel.call('bands.progressive', { amount: taxable.toString(), bands, rounding }).total);
    const adjusted = ctx.kernel.call('adjustments.apply', {
      base: taxBeforeRelief.toString(),
      adjustments: statutory.reliefs.map((r) => ({ kind: 'fixed' as const, id: r.code, amount: (-r.amount).toString() })),
      rounding,
      floorAtZero: true,
    });
    tax = BigInt(adjusted.result);
    lines.push({
      kind: 'tax',
      code: 'TAX',
      name: 'Income tax',
      amount: taxBeforeRelief.toString(),
      base: taxable.toString(),
      source: statutoryRule?.id ?? 'none',
    });
    for (const step of adjusted.steps) {
      const relief = statutory.reliefs.find((r) => r.code === step.id);
      lines.push({
        kind: 'relief',
        code: step.id,
        name: relief?.name ?? step.id,
        amount: (-BigInt(step.delta)).toString(),
        source: statutoryRule?.id ?? 'none',
      });
    }
  }

  const employeeContributions = sum(lines.filter((l) => l.kind === 'contribution').map((l) => BigInt(l.amount)));
  const otherDeductions = sum(lines.filter((l) => l.kind === 'deduction').map((l) => BigInt(l.amount)));
  const net = gross - employeeContributions - tax - otherDeductions;
  return {
    employeeId: req.employeeId,
    periodStart: req.periodStart,
    periodEnd: req.periodEnd,
    currency: req.currency,
    lines,
    gross: gross.toString(),
    taxablePay: taxable.toString(),
    taxBeforeRelief: taxBeforeRelief.toString(),
    tax: tax.toString(),
    employeeContributions: employeeContributions.toString(),
    otherDeductions: otherDeductions.toString(),
    net: net.toString(),
    employerContributions: sum(employerShares).toString(),
    rulesApplied,
  };
}
