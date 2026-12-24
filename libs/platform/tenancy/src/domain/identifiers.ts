import { isUuid } from '@ew/shared/utils';

const SQL_IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

/** Quote a SQL identifier that we generated ourselves. Anything else is refused, never escaped. */
export function ident(name: string): string {
  if (!SQL_IDENT.test(name)) throw new Error(`Refusing unsafe SQL identifier "${name}"`);
  return `"${name}"`;
}

/** Each workspace's records live in their own schema: t_<tenant id without dashes>. */
export function tenantSchema(tenantId: string): string {
  if (!isUuid(tenantId)) throw new Error(`Invalid tenant id "${tenantId}"`);
  return `t_${tenantId.replace(/-/g, '')}`;
}
