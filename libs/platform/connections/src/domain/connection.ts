import { z } from 'zod';
import { connectorKeySchema, connectorNameSchema } from '@ew/shared/contracts';

export const connectionKeySchema = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9]{1,39}$/, 'Use 2 to 40 letters and digits, starting with a lowercase letter');

const headerName = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);

/** A web API: requests go to paths under its base URL, with its authentication added. */
export const httpConfigSchema = z
  .object({
    baseUrl: z.url().refine((u) => /^https?:\/\//.test(u), 'Use an https URL'),
    auth: z
      .discriminatedUnion('scheme', [
        z.object({ scheme: z.literal('none') }).strict(),
        z.object({ scheme: z.literal('bearer') }).strict(),
        z.object({ scheme: z.literal('basic') }).strict(),
        z.object({ scheme: z.literal('header'), header: headerName }).strict(),
        z.object({ scheme: z.literal('query'), param: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }).strict(),
      ])
      .default({ scheme: 'none' }),
    /** Fixed, non-secret headers sent with every request. */
    headers: z.record(headerName, z.string().max(1000)).default({}),
    timeoutMs: z.number().int().min(100).max(30_000).default(10_000),
  })
  .strict();

/** Secrets of a web API connection: a token, a user and password, or a key value. */
export const httpSecretsSchema = z
  .object({
    token: z.string().max(10_000).optional(),
    username: z.string().max(500).optional(),
    password: z.string().max(10_000).optional(),
    value: z.string().max(10_000).optional(),
  })
  .strict();

/** An SMTP server for sending email. */
export const smtpConfigSchema = z
  .object({
    host: z.string().min(1).max(253),
    port: z.number().int().min(1).max(65535).default(587),
    /** true: TLS from the start (port 465); false: STARTTLS, which is required. */
    secure: z.boolean().default(false),
    from: z.email(),
    fromName: z.string().max(120).optional(),
  })
  .strict();

export const smtpSecretsSchema = z
  .object({ username: z.string().max(500).optional(), password: z.string().max(10_000).optional() })
  .strict();

/**
 * A connection to a connector (ADR 0038): which connector, the environment, what the person entered
 * (secret fields go in the secrets) and the permissions they chose.
 */
export const connectorConfigSchema = z
  .object({
    connector: connectorKeySchema,
    /** Where the definition comes from: the platform's catalog or the workspace's own connectors. */
    source: z.enum(['platform', 'workspace']),
    environment: connectorNameSchema.optional(),
    /** The connector version this connection uses; a newer published version is an upgrade (ADR 0039). */
    version: z
      .string()
      .regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/)
      .optional(),
    fields: z.record(connectorNameSchema, z.union([z.string().max(10_000), z.number(), z.boolean()])).default({}),
    permissions: z.array(connectorNameSchema).max(50).default([]),
    /** OAuth with the workspace's own app (client id in fields, secret in secrets) instead of the platform's. */
    ownApp: z.boolean().default(false),
  })
  .strict();
export const connectorSecretsSchema = z.record(connectorNameSchema, z.string().max(10_000));
export type ConnectorConfig = z.infer<typeof connectorConfigSchema>;

export const connectionInputSchema = z.discriminatedUnion('kind', [
  z
    .object({
      key: connectionKeySchema,
      kind: z.literal('http'),
      name: z.string().trim().min(1).max(120),
      config: httpConfigSchema,
      secrets: httpSecretsSchema.optional(),
    })
    .strict(),
  z
    .object({
      key: connectionKeySchema,
      kind: z.literal('smtp'),
      name: z.string().trim().min(1).max(120),
      config: smtpConfigSchema,
      secrets: smtpSecretsSchema.optional(),
    })
    .strict(),
  z
    .object({
      key: connectionKeySchema,
      kind: z.literal('connector'),
      name: z.string().trim().min(1).max(120),
      config: connectorConfigSchema,
      secrets: connectorSecretsSchema.optional(),
    })
    .strict(),
]);
/** What callers send (defaults may be left out). */
export type ConnectionInput = z.input<typeof connectionInputSchema>;
export type HttpConfig = z.infer<typeof httpConfigSchema>;
export type SmtpConfig = z.infer<typeof smtpConfigSchema>;

/** A connection as anyone sees it: configuration and which secrets are set, never their values. */
export interface Connection {
  readonly key: string;
  readonly kind: 'http' | 'smtp' | 'connector';
  readonly name: string;
  readonly config: HttpConfig | SmtpConfig | ConnectorConfig;
  readonly secretsSet: readonly string[];
  /** Connectors: when the person signed in and until when the token holds (never the token). */
  readonly signIn?: { readonly signedInAt?: string; readonly expiresAt?: string; readonly scope?: string; readonly by?: string };
  readonly version: number;
  readonly updatedAt: string;
}
