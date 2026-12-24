import { z } from 'zod';
import { defineEvent } from './contracts';

const values = z.record(z.string(), z.unknown()).nullable();
const recordChange = z.object({ object: z.string(), id: z.uuid(), before: values, after: values });

/** Events the platform itself emits. Modules register theirs the same way. */
export const RECORD_CREATED = defineEvent('record.created', 1, recordChange);
export const RECORD_UPDATED = defineEvent('record.updated', 1, recordChange);
export const RECORD_DELETED = defineEvent('record.deleted', 1, recordChange);
/** A deleted record was brought back (`before` is null, `after` its values). */
export const RECORD_RESTORED = defineEvent('record.restored', 1, recordChange);
/** A record moved along a status flow (the move is in `transition`). */
export const RECORD_TRANSITIONED = defineEvent(
  'record.transitioned',
  1,
  recordChange.extend({ transition: z.object({ field: z.string(), event: z.string(), from: z.string(), to: z.string() }) }),
);
export const PLATFORM_EVENTS = [RECORD_CREATED, RECORD_UPDATED, RECORD_DELETED, RECORD_RESTORED, RECORD_TRANSITIONED];
