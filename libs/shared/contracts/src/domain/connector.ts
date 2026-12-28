import { z } from 'zod';

/**
 * Connectors (ADR 0038): one JSON description of an outside service, which workspaces connect to
 * and use from workflows and the assistant. Every value a request sends is a template
 * (`{{ expression }}`); the connections library parses and checks them (`checkConnectorDefinition`).
 */

/** Platform and workspace connector keys: "mpesa", "google-sheets". */
export const connectorKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,39}$/, 'Use 2 to 40 lowercase letters, digits or dashes, starting with a letter');

/** Keys of fields, inputs, outputs, permissions, actions and triggers. Snake case is allowed so imported APIs keep their names. */
export const connectorNameSchema = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/, 'Use up to 60 letters, digits or _, starting with a letter');

/** A dot path into JSON: "data.items", "Body.stkCallback.ResultCode", "items[0].id". Empty means the whole value. */
export const jsonPathSchema = z
  .string()
  .max(300)
  .regex(/^([A-Za-z0-9_$@-]+|\[\d+\])?((\.[A-Za-z0-9_$@-]+)|(\[\d+\]))*$/, 'A dot path such as data.items or items[0].id');

const template = z.string().max(4000);
const label = z.string().trim().min(1).max(120);
const headerName = z.string().regex(/^[A-Za-z0-9-]{1,64}$/, 'A header name');

export const CONNECTOR_PARAM_TYPES = [
  'text',
  'longText',
  'number',
  'integer',
  'boolean',
  'date',
  'datetime',
  'select',
  'list',
  'json',
  'secret',
] as const;
export type ConnectorParamType = (typeof CONNECTOR_PARAM_TYPES)[number];

/** A value a person enters (fields, action inputs, trigger settings) or one an action returns (outputs). */
export const connectorParamSchema = z
  .object({
    key: connectorNameSchema,
    label,
    type: z.enum(CONNECTOR_PARAM_TYPES).default('text'),
    required: z.boolean().optional(),
    description: z.string().max(1000).optional(),
    placeholder: z.string().max(200).optional(),
    default: z.union([z.string().max(2000), z.number(), z.boolean()]).optional(),
    options: z
      .array(z.object({ value: z.string().max(200), label: z.string().max(120) }).strict())
      .max(200)
      .optional(),
    /** Outputs and trigger fields: where the value is in the answer or item (default: its key). */
    path: jsonPathSchema.optional(),
  })
  .strict();
export type ConnectorParam = z.infer<typeof connectorParamSchema>;

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

/** One request. Every string is a template; values that come out missing are left out. */
export const connectorRequestSchema = z
  .object({
    method: z.enum(HTTP_METHODS),
    /** "/v1/things/{{input.id}}" under the base URL, or a full https URL on the base host or one of `hosts`. */
    path: template.min(1),
    query: z.record(z.string().regex(/^[A-Za-z0-9_.[\]-]{1,100}$/, 'A query parameter name'), template).optional(),
    headers: z.record(headerName, template).optional(),
    /** Any JSON; strings in it are templates. */
    body: z.json().optional(),
    /** json (default) or form (application/x-www-form-urlencoded). */
    bodyType: z.enum(['json', 'form']).optional(),
  })
  .strict();
export type ConnectorRequest = z.infer<typeof connectorRequestSchema>;

const applyToken = z
  .object({
    in: z.enum(['header', 'query']).default('header'),
    name: z.string().min(1).max(64).default('Authorization'),
    value: template.default('Bearer {{auth.token}}'),
  })
  .strict();

export const connectorAuthSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }).strict(),
  z
    .object({
      type: z.literal('apiKey'),
      in: z.enum(['header', 'query']),
      name: z.string().min(1).max(64),
      value: template,
    })
    .strict(),
  z.object({ type: z.literal('bearer'), token: template }).strict(),
  z.object({ type: z.literal('basic'), username: template, password: template }).strict(),
  z
    .object({
      type: z.literal('oauth2'),
      grant: z.enum(['authorizationCode', 'clientCredentials']),
      /** Where people sign in (authorization code only). */
      authorizeUrl: template.optional(),
      tokenUrl: template,
      scopeSeparator: z.string().max(3).default(' '),
      pkce: z.boolean().default(true),
      /** How the client id and secret go to the token URL: in the form body or as basic auth. */
      clientAuth: z.enum(['body', 'header']).default('body'),
      authorizeParams: z.record(z.string().max(64), template).optional(),
      tokenParams: z.record(z.string().max(64), template).optional(),
      apply: applyToken.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('tokenExchange'),
      /** The request that returns a token, such as GET /oauth/v1/generate with basic auth from the fields. */
      request: connectorRequestSchema,
      tokenPath: jsonPathSchema.default('access_token'),
      /** Seconds until the token expires, from the answer; otherwise `expiresInSeconds`; otherwise one hour. */
      expiresInPath: jsonPathSchema.optional(),
      expiresInSeconds: z
        .number()
        .int()
        .min(30)
        .max(86_400 * 90)
        .optional(),
      apply: applyToken.default({ in: 'header', name: 'Authorization', value: 'Bearer {{auth.token}}' }),
    })
    .strict(),
]);
export type ConnectorAuth = z.infer<typeof connectorAuthSchema>;

export const connectorPermissionSchema = z
  .object({
    key: connectorNameSchema,
    label,
    description: z.string().max(1000).optional(),
    /** OAuth scopes this permission needs. */
    scopes: z.array(z.string().min(1).max(300)).max(50).optional(),
    /** Selected when connecting unless the person clears it (default true). */
    default: z.boolean().optional(),
    /** Always on: the connector does not work without it. */
    required: z.boolean().optional(),
  })
  .strict();
export type ConnectorPermission = z.infer<typeof connectorPermissionSchema>;

const maxPages = z.number().int().min(1).max(20).default(5);
export const connectorPaginateSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('cursor'),
      itemsPath: jsonPathSchema,
      cursorPath: jsonPathSchema,
      param: z.string().min(1).max(100),
      maxPages,
    })
    .strict(),
  z
    .object({
      type: z.literal('page'),
      itemsPath: jsonPathSchema,
      param: z.string().min(1).max(100),
      start: z.number().int().min(0).default(1),
      maxPages,
    })
    .strict(),
  z
    .object({
      type: z.literal('offset'),
      itemsPath: jsonPathSchema,
      param: z.string().min(1).max(100),
      limitParam: z.string().min(1).max(100).optional(),
      limit: z.number().int().min(1).max(1000),
      maxPages,
    })
    .strict(),
  z.object({ type: z.literal('nextUrl'), itemsPath: jsonPathSchema, nextPath: jsonPathSchema, maxPages }).strict(),
]);
export type ConnectorPaginate = z.infer<typeof connectorPaginateSchema>;

export const connectorActionSchema = z
  .object({
    key: connectorNameSchema,
    name: label,
    description: z.string().max(2000).optional(),
    /** read: looks only (the assistant may run it); write: changes or sends something (confirmed first). */
    kind: z.enum(['read', 'write']),
    /** Deletes or cannot be undone: shown in red before it runs. */
    destructive: z.boolean().optional(),
    /** The permission the connection must have for this action. */
    permission: connectorNameSchema.optional(),
    /** The domain it belongs to in the step panel (a key of the connector's groups, such as message). */
    group: connectorNameSchema.optional(),
    input: z.array(connectorParamSchema).max(60).default([]),
    /** Values worked out first, in order, for use as `vars.<key>` (such as one timestamp used twice). */
    vars: z.record(connectorNameSchema, template).optional(),
    request: connectorRequestSchema,
    output: z
      .object({
        /** Where the result is in the answer (default: all of it). */
        path: jsonPathSchema.optional(),
        /** Typed fields of the result that workflow steps can use. */
        fields: z.array(connectorParamSchema).max(50).optional(),
      })
      .strict()
      .optional(),
    paginate: connectorPaginateSchema.optional(),
    errors: z.object({ messagePath: jsonPathSchema }).strict().optional(),
  })
  .strict();
export type ConnectorAction = z.infer<typeof connectorActionSchema>;

const triggerBase = {
  key: connectorNameSchema,
  name: label,
  description: z.string().max(2000).optional(),
  permission: connectorNameSchema.optional(),
  /** The domain it belongs to in the step panel (a key of the connector's groups). */
  group: connectorNameSchema.optional(),
  /** Settings chosen in the workflow (such as which channel). Templates read them as `input`. */
  input: z.array(connectorParamSchema).max(30).default([]),
  /** Where the items are (default: the whole value; a single object is one item). */
  itemsPath: jsonPathSchema.optional(),
  /** Fields of each item that workflows see as `payload`. */
  output: z.array(connectorParamSchema).max(50).default([]),
};

export const connectorTriggerSchema = z.discriminatedUnion('kind', [
  z
    .object({
      ...triggerBase,
      kind: z.literal('poll'),
      vars: z.record(connectorNameSchema, template).optional(),
      request: connectorRequestSchema,
      /** The id of an item, so each starts one run. */
      idPath: jsonPathSchema,
      intervalMinutes: z.number().int().min(1).max(1440).default(5),
    })
    .strict(),
  z
    .object({
      ...triggerBase,
      kind: z.literal('webhook'),
      /** Repeated deliveries of an item with the same id start nothing new. */
      idPath: jsonPathSchema.optional(),
      /** Only these events start runs (such as type equals "message"). */
      event: z
        .object({ path: jsonPathSchema, equals: z.union([z.string().max(200), z.array(z.string().max(200)).min(1).max(50)]) })
        .strict()
        .optional(),
      signature: z
        .object({
          header: z.string().min(1).max(64),
          algorithm: z.literal('hmacSha256'),
          /** The signing secret, usually a secret field: "{{fields.signingSecret}}". */
          secret: template,
          encoding: z.enum(['hex', 'base64']).default('hex'),
          /** Text before the signature in the header, such as "sha256=" or "v0=". */
          prefix: z.string().max(20).optional(),
          /** What is signed: "{{body}}" (default) or e.g. "v0:{{headers['x-slack-request-timestamp']}}:{{body}}". */
          signed: template.optional(),
          /** A header with the send time in seconds; requests older than five minutes are refused. */
          timestampHeader: z.string().min(1).max(64).optional(),
        })
        .strict()
        .optional(),
      /** A reply instead of starting runs, for checks such as a URL challenge. */
      respond: z
        .object({
          when: z.object({ path: jsonPathSchema, equals: z.string().max(200) }).strict(),
          body: z.json(),
        })
        .strict()
        .optional(),
    })
    .strict(),
]);
export type ConnectorTrigger = z.infer<typeof connectorTriggerSchema>;

export const CONNECTOR_CATEGORIES = [
  'payments',
  'messaging',
  'email',
  'productivity',
  'projects',
  'crm',
  'accounting',
  'storage',
  'commerce',
  'marketing',
  'developer',
  'other',
] as const;

const LOGO = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

export const connectorDefinitionSchema = z
  .object({
    schema: z.literal(1),
    key: connectorKeySchema,
    version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/, 'A version such as 1.0.0'),
    name: label,
    summary: z.string().trim().min(1).max(200),
    description: z.string().max(4000).optional(),
    category: z.enum(CONNECTOR_CATEGORIES).default('other'),
    logo: z
      .string()
      .max(200_000)
      .refine((v) => LOGO.test(v) || /^https:\/\/[^\s]+$/.test(v), 'A PNG, JPEG, WebP or SVG image, or an https address')
      .optional(),
    accent: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional(),
    website: z.url().optional(),
    docs: z.url().optional(),
    /** Where requests go; may use fields ("https://{{fields.shop}}.example.com/api"). */
    baseUrl: template.optional(),
    /** Instead of one base URL: a choice such as Sandbox and Production. */
    environments: z
      .array(z.object({ key: connectorNameSchema, name: label, baseUrl: template }).strict())
      .min(1)
      .max(5)
      .optional(),
    /** Other https hosts actions may call with full URLs (sign-in is added to them too). */
    hosts: z
      .array(z.string().regex(/^[a-z0-9.-]{1,253}$/, 'A host name'))
      .max(10)
      .optional(),
    fields: z.array(connectorParamSchema).max(30).default([]),
    auth: connectorAuthSchema,
    permissions: z.array(connectorPermissionSchema).max(50).default([]),
    /** Domains the step panel groups actions and triggers by, in this order (such as Message, Call). */
    groups: z
      .array(z.object({ key: connectorNameSchema, name: label, description: z.string().max(500).optional() }).strict())
      .max(40)
      .default([]),
    actions: z.array(connectorActionSchema).max(300).default([]),
    triggers: z.array(connectorTriggerSchema).max(50).default([]),
    test: z
      .object({ request: connectorRequestSchema, okStatus: z.array(z.number().int().min(100).max(599)).max(10).optional() })
      .strict()
      .optional(),
  })
  .strict()
  .refine((d) => d.baseUrl !== undefined || d.environments !== undefined, {
    error: 'Give a base URL or environments',
    path: ['baseUrl'],
  });
/** A connector as stored and served (defaults filled in). */
export type ConnectorDefinition = z.infer<typeof connectorDefinitionSchema>;
/** A connector as written (defaults may be left out). */
export type ConnectorDefinitionInput = z.input<typeof connectorDefinitionSchema>;

/** The workflow output type an action output or trigger field gets (json and lists are kept untyped). */
export const CONNECTOR_PARAM_OUTPUT: Readonly<Record<ConnectorParamType, 'text' | 'number' | 'bool' | 'date' | undefined>> = {
  text: 'text',
  longText: 'text',
  number: 'number',
  integer: 'number',
  boolean: 'bool',
  date: 'date',
  datetime: 'text',
  select: 'text',
  secret: 'text',
  list: undefined,
  json: undefined,
};

/** What a connection can do, for the workflow editor and the assistant (no secrets, no logos). */
export interface ConnectionAbilities {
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
