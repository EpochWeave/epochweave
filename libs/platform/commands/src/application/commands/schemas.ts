import { z } from 'zod';

export const objectKey = z.string().regex(/^[a-z][a-z0-9]{0,19}\.[a-z][a-zA-Z0-9]{0,39}$/);
export const values = z.record(z.string(), z.unknown());
/** The version a caller read; workflows give it as exact decimal text. */
export const version = z.union([
  z.number().int().min(1),
  z
    .string()
    .regex(/^[1-9]\d{0,15}$/)
    .transform(Number),
]);

const condition = z.object({
  field: z.string(),
  op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'notContains', 'in', 'notIn', 'isNull']),
  value: z.unknown().optional(),
});
/** Holds when it, or any of `or`, does. */
export const filter = condition.extend({ or: z.array(condition).min(1).max(5).optional() });

export const currency = z.string().regex(/^[A-Z]{3}$/, 'A three-letter currency code like KES');
export const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
