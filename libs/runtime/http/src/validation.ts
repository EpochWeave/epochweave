import type { z } from 'zod';
import { DomainError } from '@ew/shared/utils';

/** A request body checked against its schema; every problem is listed in one VALIDATION_FAILED. */
export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success)
    throw new DomainError('VALIDATION_FAILED', r.error.issues.map((i) => `${i.path.join('.') || '(body)'} ${i.message}`).join('; '));
  return r.data;
}
