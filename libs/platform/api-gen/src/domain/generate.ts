import { z } from 'zod';
import type { FieldProps } from '@ew/shared/contracts';
import type { AnyCommand, CommandRegistry } from '@ew/platform/commands';
import type { ObjectModel } from '@ew/platform/data';
import { pascalCase } from '@ew/shared/utils';

export interface McpTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  /** AI apps ask the person before they run a tool that may delete or take away. */
  readonly annotations: { readonly readOnlyHint: boolean; readonly destructiveHint: boolean };
}

/** A command's input as JSON Schema, without what a reader learns nothing from: AI apps pay for every word of it. */
function inputSchema(input: z.ZodType): Record<string, unknown> {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(input, {
    io: 'input',
    override: ({ jsonSchema }) => {
      if (jsonSchema.format !== undefined) delete jsonSchema.pattern;
      if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) delete jsonSchema.maximum;
      if (jsonSchema.minimum === Number.MIN_SAFE_INTEGER) delete jsonSchema.minimum;
    },
  });
  return schema;
}

/** MCP tools for commands. Names use MCP's character set. */
export function mcpTools(commands: readonly AnyCommand[]): McpTool[] {
  return commands.map((c) => ({
    name: c.name.replace(/\./g, '_'),
    title: c.title,
    description: c.description,
    // AI clients refuse a tool whose input does not say that it is an object, also when each of its forms is one.
    inputSchema: { type: 'object', ...inputSchema(c.input) },
    // Where it depends on the input, the client asks: it cannot know before.
    annotations: { readOnlyHint: c.readOnly, destructiveHint: !c.readOnly && (c.destructive === true || c.preview !== undefined) },
  }));
}

const errorSchema = {
  type: 'object',
  required: ['code', 'message'],
  properties: { code: { type: 'string' }, message: { type: 'string' }, details: { type: 'object' } },
};

/** OpenAPI 3.1 for the REST surface: one POST per command, the same input schema as MCP. */
export function openApi(registry: CommandRegistry, info: { title: string; version: string }): Record<string, unknown> {
  const paths: Record<string, unknown> = {};
  for (const c of registry.list()) {
    paths[`/v1/commands/${c.name}`] = {
      post: {
        operationId: c.name.replace(/\./g, '_'),
        summary: c.title,
        description: c.description,
        security: [{ bearer: [] }],
        requestBody: { required: true, content: { 'application/json': { schema: inputSchema(c.input) } } },
        responses: {
          '200': { description: 'Done', content: { 'application/json': { schema: {} } } },
          '401': { description: 'Not signed in', content: { 'application/json': { schema: errorSchema } } },
          '403': {
            description: c.requires === 'member' ? 'Not allowed for this record or object' : `Needs the "${c.requires}" capability`,
            content: { 'application/json': { schema: errorSchema } },
          },
          '409': { description: 'Conflict (stale version, uniqueness)', content: { 'application/json': { schema: errorSchema } } },
          '422': { description: 'Invalid input', content: { 'application/json': { schema: errorSchema } } },
        },
      },
    };
  }
  return { openapi: '3.1.0', info, paths, components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } } };
}

function gqlType(f: FieldProps): string {
  switch (f.type) {
    case 'boolean':
      return 'Boolean';
    case 'money':
      return 'Money';
    case 'multiSelect':
      return '[String!]';
    case 'relation':
      return 'ID';
    case 'json':
    case 'file':
    case 'image':
      return 'JSON';
    default:
      // Numbers are exact decimal strings, dates ISO strings: the engine's conventions.
      return 'String';
  }
}

export interface GraphqlPlan {
  readonly sdl: string;
  /** Query field -> the object it reads and how. */
  readonly queries: Readonly<Record<string, { readonly object: string; readonly kind: 'get' | 'list' }>>;
}

/** GraphQL types and queries generated from the workspace's objects. Writes go through commands. */
export function graphqlPlan(models: ReadonlyMap<string, ObjectModel>): GraphqlPlan {
  const roots: Record<string, { object: string; kind: 'get' | 'list' }> = {};
  const out: string[] = ['scalar JSON', 'type Money { amount: String! currency: String! }', 'type PageInfo { next: String }'];
  const queries: string[] = [];
  for (const m of [...models.values()].sort((a, b) => a.object.key.localeCompare(b.object.key))) {
    const name = pascalCase(m.object.key.replace('.', '_'));
    const fields = m.fields.map((f) => `  ${f.key}: ${gqlType(f)}${f.required === true ? '!' : ''}`);
    out.push(
      `"""${m.object.labelSingular}"""\ntype ${name} {\n  id: ID!\n  version: Int!\n  createdAt: String!\n  updatedAt: String!\n${fields.join('\n')}\n}`,
    );
    out.push(`type ${name}Page { records: [${name}!]! pageInfo: PageInfo! }`);
    const field = name.charAt(0).toLowerCase() + name.slice(1);
    queries.push(`  ${field}(id: ID!): ${name}`, `  ${field}List(limit: Int, after: String): ${name}Page!`);
    roots[field] = { object: m.object.key, kind: 'get' };
    roots[`${field}List`] = { object: m.object.key, kind: 'list' };
  }
  // An empty workspace still needs a valid Query type.
  if (queries.length === 0) queries.push('  _empty: Boolean');
  out.push(`type Query {\n${queries.join('\n')}\n}`);
  out.push('type Mutation {\n  executeCommand(name: String!, input: JSON!): JSON\n}');
  return { sdl: `${out.join('\n\n')}\n`, queries: roots };
}
