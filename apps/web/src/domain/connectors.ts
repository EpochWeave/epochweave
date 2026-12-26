import type { ConnectorDefinition, ConnectorParam } from '@ew/shared/contracts';

/** A connector as the catalog serves it (connectors.catalog). */
export interface AvailableConnector {
  readonly source: 'platform' | 'workspace';
  readonly definition: ConnectorDefinition;
  readonly version?: number;
  readonly updatedAt?: string;
  /** OAuth connectors: the platform offers one-click sign-in. */
  readonly platformApp: boolean;
  /** Published connectors: who made it, and how far it is vouched for (ADR 0039). */
  readonly label?: 'official' | 'verified' | 'community';
  readonly publisher?: string;
  readonly featured?: boolean;
}

/** "By EpochWeave", or the publisher, for a published connector. */
export function madeBy(c: AvailableConnector): string | undefined {
  return c.publisher !== undefined ? `By ${c.publisher}` : undefined;
}

export interface ConnectorConfig {
  readonly connector: string;
  readonly source: 'platform' | 'workspace';
  readonly environment?: string;
  readonly fields: Readonly<Record<string, string | number | boolean>>;
  readonly permissions: readonly string[];
  readonly ownApp: boolean;
  /** The published version the connection uses; a newer one is offered as an update. */
  readonly version?: string;
}

/** A connection as connections.list returns it (never secret values or tokens). */
export interface ConnectionView {
  readonly key: string;
  readonly kind: 'http' | 'smtp' | 'connector';
  readonly name: string;
  readonly config: Record<string, unknown>;
  readonly secretsSet: readonly string[];
  readonly version: number;
  readonly signIn?: { readonly signedInAt?: string; readonly expiresAt?: string; readonly scope?: string; readonly by?: string };
}

/** What a connection can do (connections.actions). */
export interface Abilities {
  readonly connection: string;
  readonly name: string;
  readonly connector: { readonly key: string; readonly name: string; readonly source: 'platform' | 'workspace' };
  readonly actions: readonly {
    readonly key: string;
    readonly name: string;
    readonly description?: string;
    readonly kind: 'read' | 'write';
    readonly destructive: boolean;
    readonly input: readonly ConnectorParam[];
    readonly output: readonly ConnectorParam[];
  }[];
  readonly triggers: readonly {
    readonly key: string;
    readonly name: string;
    readonly description?: string;
    readonly kind: 'poll' | 'webhook';
    readonly input: readonly ConnectorParam[];
    readonly output: readonly ConnectorParam[];
  }[];
}

export const CATEGORY_LABEL: Readonly<Record<string, string>> = {
  payments: 'Payments',
  messaging: 'Messaging',
  email: 'Email',
  productivity: 'Productivity',
  projects: 'Projects and tasks',
  crm: 'Customers and sales',
  accounting: 'Accounting',
  storage: 'Files and storage',
  commerce: 'Shops and commerce',
  marketing: 'Marketing',
  developer: 'Developer tools',
  other: 'Other',
};

/** Fields a workspace's own OAuth app needs. */
export const OWN_APP_FIELDS: readonly ConnectorParam[] = [
  { key: 'clientId', label: 'Client ID', type: 'text', required: true },
  { key: 'clientSecret', label: 'Client secret', type: 'secret', required: true },
];

/** How a connector's tile looks (shared with module tiles). */
export function connectorLook(d: Pick<ConnectorDefinition, 'key' | 'name' | 'logo' | 'accent'>): {
  key: string;
  name: string;
  publisher: string;
  tier: string;
  logo?: string;
  accent?: string;
} {
  return {
    key: d.key,
    name: d.name,
    publisher: '',
    tier: '',
    ...(d.logo !== undefined ? { logo: d.logo } : {}),
    ...(d.accent !== undefined ? { accent: d.accent } : {}),
  };
}

/** Whether the connection needs someone to sign in, and how its sign-in reads. */
export function signInState(def: ConnectorDefinition | undefined, c: ConnectionView): 'signedIn' | 'needed' | 'none' {
  if (!def || def.auth.type !== 'oauth2' || def.auth.grant !== 'authorizationCode') return 'none';
  return c.signIn?.signedInAt !== undefined ? 'signedIn' : 'needed';
}

/** A one-line description of how a connector signs in. */
export function authLabel(def: ConnectorDefinition): string {
  const a = def.auth;
  switch (a.type) {
    case 'none':
      return 'No sign-in';
    case 'apiKey':
      return `API key in ${a.in === 'header' ? `the ${a.name} header` : `the ${a.name} parameter`}`;
    case 'bearer':
      return 'A token';
    case 'basic':
      return 'User name and password';
    case 'oauth2':
      return a.grant === 'authorizationCode' ? 'Sign in with the service (OAuth)' : 'App credentials (OAuth)';
    case 'tokenExchange':
      return 'Keys exchanged for a token';
  }
}

/** A connector to start from when writing one by hand. */
export function blankConnector(): Record<string, unknown> {
  return {
    schema: 1,
    key: 'my-service',
    version: '1.0.0',
    name: 'My service',
    summary: 'What this service does for us',
    category: 'other',
    baseUrl: 'https://api.example.com',
    fields: [{ key: 'apiKey', label: 'API key', type: 'secret', required: true }],
    auth: { type: 'apiKey', in: 'header', name: 'X-Api-Key', value: '{{fields.apiKey}}' },
    permissions: [],
    actions: [
      {
        key: 'getStatus',
        name: 'Get the status',
        kind: 'read',
        input: [],
        request: { method: 'GET', path: '/status' },
      },
    ],
    triggers: [],
  };
}

/** The workflow output types of an action's or trigger's fields. */
export function outputTypes(fields: readonly ConnectorParam[]): Record<string, 'text' | 'number' | 'bool' | 'date'> {
  const out: Record<string, 'text' | 'number' | 'bool' | 'date'> = {};
  for (const f of fields) {
    const t =
      f.type === 'number' || f.type === 'integer'
        ? 'number'
        : f.type === 'boolean'
          ? 'bool'
          : f.type === 'date'
            ? 'date'
            : f.type === 'json' || f.type === 'list'
              ? undefined
              : 'text';
    if (t !== undefined && /^[a-z][a-zA-Z0-9]{0,39}$/.test(f.key)) out[f.key] = t;
  }
  return out;
}

/** A newer published version than the one a connection uses, if there is one. */
export function updateFor(connector: AvailableConnector | undefined, config: Record<string, unknown>): string | undefined {
  const pinned = typeof config['version'] === 'string' ? config['version'] : undefined;
  if (connector?.source !== 'platform' || pinned === undefined) return undefined;
  const latest = connector.definition.version;
  const n = (v: string) => v.split('.').map(Number);
  const [a, b] = [n(latest), n(pinned)];
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0) ? latest : undefined;
  }
  return undefined;
}
