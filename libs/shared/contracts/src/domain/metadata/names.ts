/** Names and ids of the metadata model. */
import { z } from 'zod';

export const IDENT = /^[a-z][a-zA-Z0-9]{0,39}$/;

export const NAMESPACE = /^[a-z][a-z0-9]{0,19}$/;

export const identSchema = z.string().regex(IDENT, 'camelCase identifier, max 40 chars');

/** Object keys are namespaced by the layer that defines them: "ledger.journalEntry", "custom.unit". */
export const objectKeySchema = z.string().regex(/^[a-z][a-z0-9]{0,19}\.[a-z][a-zA-Z0-9]{0,39}$/, 'namespace.objectName');

export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');

export function objectComponentId(objectKey: string): string {
  return `object:${objectKey}`;
}

export function fieldComponentId(objectKey: string, fieldKey: string): string {
  return `field:${objectKey}.${fieldKey}`;
}

export function namespaceOf(objectKey: string): string {
  const ns = objectKey.split('.')[0];
  if (ns === undefined || ns === '') throw new Error(`Invalid object key ${objectKey}`);
  return ns;
}
