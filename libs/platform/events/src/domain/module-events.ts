import { z } from 'zod';
import type { EventFieldType, ModuleEventContract } from '@ew/shared/contracts';
import { defineEvent, type EventContract } from './contracts';

const DECIMAL = /^-?\d+(\.\d+)?$/;

const FIELD: Readonly<Record<EventFieldType, z.ZodType>> = {
  text: z.string().max(10_000),
  number: z.string().regex(DECIMAL),
  bool: z.boolean(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  datetime: z.iso.datetime({ offset: true }),
  money: z.object({ amount: z.string().regex(DECIMAL), currency: z.string().regex(/^[A-Z]{3}$/) }).strict(),
};

/**
 * The bus contract of a module's event, built from its declaration: exactly the declared fields,
 * each of its type or empty. Numbers travel as decimal text, as everywhere in the platform.
 */
export function moduleEventContract(e: ModuleEventContract): EventContract {
  const shape = Object.fromEntries(Object.entries(e.payload).map(([k, t]) => [k, FIELD[t].nullable().optional()]));
  return defineEvent(e.type, e.version, z.object(shape).strict());
}
