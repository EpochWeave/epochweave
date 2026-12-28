import { z } from 'zod';

/**
 * A field of an object, or of the record a relation points to: "date", "entry.date".
 */
export const fieldPathSchema = z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}(\.[a-z][a-zA-Z0-9]{0,62})?$/, 'A field, or relation.field');
