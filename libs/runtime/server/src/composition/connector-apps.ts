import { z } from 'zod';
import type { OAuthApp } from '@ew/platform/connections';

const appsSchema = z.record(
  z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
  z.object({ clientId: z.string().min(1).max(500), clientSecret: z.string().min(1).max(2000) }).strict(),
);

/**
 * The platform's OAuth apps from CONNECTOR_OAUTH_APPS: JSON keyed by connector key, such as
 * {"slack":{"clientId":"…","clientSecret":"…"}} (ADR 0038). Unset: none, so workspaces bring their own.
 */
export function connectorOauthApps(value: string | undefined): Readonly<Record<string, OAuthApp>> {
  if (value === undefined || value.trim() === '') return {};
  let json: unknown;
  try {
    json = JSON.parse(value);
  } catch {
    throw new Error('CONNECTOR_OAUTH_APPS must be JSON');
  }
  const r = appsSchema.safeParse(json);
  if (!r.success) throw new Error(`CONNECTOR_OAUTH_APPS: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return r.data;
}
