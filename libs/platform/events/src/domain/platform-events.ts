import { z } from 'zod';
import { defineEvent } from './contracts';

const values = z.record(z.string(), z.unknown()).nullable();
const recordChange = z.object({ object: z.string(), id: z.uuid(), before: values, after: values });

/** Events the platform itself emits. Modules register theirs the same way. */
export const RECORD_CREATED = defineEvent('record.created', 1, recordChange);
export const RECORD_UPDATED = defineEvent('record.updated', 1, recordChange);
export const RECORD_DELETED = defineEvent('record.deleted', 1, recordChange);
export const PLATFORM_EVENTS = [RECORD_CREATED, RECORD_UPDATED, RECORD_DELETED];
