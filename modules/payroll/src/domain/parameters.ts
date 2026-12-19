import { z } from 'zod';

/**
 * The shapes the payroll module expects from decision models. Rule packs (a country's statutory
 * rules) and tenants (company allowances) write decision models that return these. Amounts are
 * integer minor units; rates are basis points (1500 = 15%).
 */
const minor = z.union([z.number().int(), z.string().regex(/^-?\d+$/)]).transform((v) => BigInt(v));
const rateBp = z.number().int().min(-1_000_000).max(1_000_000);
const roundingSchema = z
  .object({
    mode: z.enum(['halfUp', 'halfEven', 'down', 'up', 'floor', 'ceiling']).default('halfUp'),
    increment: minor.optional(),
  })
  .default({ mode: 'halfUp' });

/** Base a percentage applies to. */
const baseSchema = z.enum(['gross', 'basic']).default('gross');

export const contributionSchema = z.object({
  code: z.string().min(1).max(40),
  name: z.string().min(1).max(120),
  rateBp,
  base: baseSchema,
  /** The part of the base below the floor is excluded. */
  baseFloor: minor.optional(),
  /** The base is capped here. */
  baseCeiling: minor.optional(),
  minimum: minor.optional(),
  maximum: minor.optional(),
  /** Reduces taxable pay. */
  deductible: z.boolean().default(false),
  /** Employer's share on the same base, if any. */
  employerRateBp: rateBp.optional(),
});
export type Contribution = z.infer<typeof contributionSchema>;

export const bandSchema = z.object({ upTo: minor.optional(), rateBp });

export const reliefSchema = z.object({
  code: z.string().min(1).max(40),
  name: z.string().min(1).max(120),
  amount: minor,
});

/** Output of the decision model in force for group payroll.statutory. */
export const statutorySchema = z.object({
  rounding: roundingSchema,
  bands: z.array(bandSchema).default([]),
  contributions: z.array(contributionSchema).default([]),
  reliefs: z.array(reliefSchema).default([]),
});
export type Statutory = z.infer<typeof statutorySchema>;

/** One allowance or deduction returned by a payroll.items decision model. */
export const itemSchema = z
  .object({
    code: z.string().min(1).max(40),
    name: z.string().min(1).max(120),
    kind: z.enum(['earning', 'deduction']),
    /** Fixed amount, or a percentage of `of`. */
    amount: minor.optional(),
    rateBp: rateBp.optional(),
    /** Earnings may only be a percentage of basic pay; deductions of basic or gross. */
    of: z.enum(['basic', 'gross']).default('basic'),
    /** Earnings: counts towards taxable pay. */
    taxable: z.boolean().default(true),
    /** Deductions: taken before tax (reduces taxable pay). */
    preTax: z.boolean().default(false),
  })
  .refine((i) => (i.amount === undefined) !== (i.rateBp === undefined), { error: 'give exactly one of amount and rateBp' })
  .refine((i) => i.kind === 'deduction' || i.of === 'basic', { error: 'earnings can only be a percentage of basic pay' });
export type Item = z.infer<typeof itemSchema>;

export const itemsOutputSchema = z.object({ items: z.array(itemSchema).default([]) });

export class PayrollRuleError extends Error {
  override readonly name = 'PayrollRuleError';
  constructor(
    readonly ruleId: string,
    message: string,
  ) {
    super(`${ruleId}: ${message}`);
  }
}

export function parseRuleOutput<T>(ruleId: string, schema: z.ZodType<T>, output: unknown): T {
  const parsed = schema.safeParse(output);
  if (!parsed.success) {
    throw new PayrollRuleError(
      ruleId,
      `returned an unexpected shape: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
    );
  }
  return parsed.data;
}
