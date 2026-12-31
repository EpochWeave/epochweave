import { z } from 'zod';

/**
 * What a design can hold besides records and rules: amounts worked out, printed pages, reports, work that happens by
 * itself, things there are only so many of, numbers the system gives, stages that lock, and moves for some roles.
 */
export const WORK = ['calculation', 'document', 'report', 'workflow', 'limit', 'numbering', 'lock', 'role'] as const;

/**
 * One business description and what a good design for it must contain. Expectations name concepts
 * with the words people might use for them; the composer may pick any of them, in any language
 * the description is written in.
 */
export const evalCaseSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,59}$/),
    industry: z.string().min(1).max(60),
    lang: z.string().regex(/^[a-z]{2}$/),
    description: z.string().min(10).max(6000),
    expect: z
      .array(
        z
          .object({
            /** Words for the concept; an object whose singular or plural name uses one covers it. */
            names: z.array(z.string().min(1).max(60)).min(1).max(12),
            /** The concept's records move through stages, so its object needs a status flow. */
            flow: z.boolean().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(8),
    /** What the description asks for besides records, their stages and their rules. */
    needs: z.array(z.enum(WORK)).max(WORK.length).optional(),
    /** More objects than this is a sign the design is not kept small. */
    maxObjects: z.number().int().min(1).max(30).optional(),
  })
  .strict();
export type EvalCase = z.infer<typeof evalCaseSchema>;

export const evalSetSchema = z
  .object({ version: z.number().int().min(1), cases: z.array(evalCaseSchema).min(1).max(1000) })
  .strict()
  .refine((s) => new Set(s.cases.map((c) => c.id)).size === s.cases.length, 'Case ids must be unique');

/** The default limit on objects, when a case does not set one. */
export const DEFAULT_MAX_OBJECTS = 10;
