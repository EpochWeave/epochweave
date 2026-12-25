import {
  GraphQLError,
  Kind,
  execute,
  parse,
  specifiedRules,
  validate,
  type DocumentNode,
  type ExecutionResult,
  type FragmentDefinitionNode,
  type GraphQLSchema,
  type SelectionSetNode,
} from 'graphql';
import { DomainError } from '@ew/shared/utils';

/**
 * Bounds on one GraphQL request, so a small query cannot ask for an enormous amount of work.
 * Every field still runs as a command with its own permission checks and rate limits.
 */
export const GRAPHQL_LIMITS = { maxTokens: 5_000, maxDepth: 8, maxFields: 300 } as const;

interface Shape {
  readonly depth: number;
  readonly fields: number;
}

function measure(set: SelectionSetNode, fragments: Map<string, FragmentDefinitionNode>, seen: Set<string>): Shape {
  let depth = 0;
  let fields = 0;
  for (const s of set.selections) {
    let inner: Shape | undefined;
    if (s.kind === Kind.FIELD) {
      fields += 1;
      if (s.selectionSet) inner = measure(s.selectionSet, fragments, seen);
      depth = Math.max(depth, 1 + (inner?.depth ?? 0));
      fields += inner?.fields ?? 0;
      continue;
    }
    if (s.kind === Kind.INLINE_FRAGMENT) inner = measure(s.selectionSet, fragments, seen);
    else {
      const fragment = fragments.get(s.name.value);
      // A fragment that spreads itself is reported by the standard NoFragmentCycles rule.
      if (!fragment || seen.has(s.name.value)) continue;
      inner = measure(fragment.selectionSet, fragments, new Set([...seen, s.name.value]));
    }
    depth = Math.max(depth, inner.depth);
    fields += inner.fields;
  }
  return { depth, fields };
}

export function limitErrors(document: DocumentNode): GraphQLError[] {
  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const d of document.definitions) if (d.kind === Kind.FRAGMENT_DEFINITION) fragments.set(d.name.value, d);
  const errors: GraphQLError[] = [];
  for (const d of document.definitions) {
    if (d.kind !== Kind.OPERATION_DEFINITION) continue;
    const shape = measure(d.selectionSet, fragments, new Set());
    if (shape.depth > GRAPHQL_LIMITS.maxDepth)
      errors.push(
        new GraphQLError(`The query is nested ${String(shape.depth)} levels deep; at most ${String(GRAPHQL_LIMITS.maxDepth)} are allowed`),
      );
    if (shape.fields > GRAPHQL_LIMITS.maxFields)
      errors.push(
        new GraphQLError(`The query asks for ${String(shape.fields)} fields; at most ${String(GRAPHQL_LIMITS.maxFields)} are allowed`),
      );
  }
  return errors;
}

export interface GraphqlRequest {
  readonly schema: GraphQLSchema;
  readonly source: string;
  readonly rootValue: Record<string, unknown>;
  readonly variableValues: Record<string, unknown> | null;
  readonly operationName: string | null;
}

/** Parse, check the limits, validate and run. */
export async function runGraphql(r: GraphqlRequest): Promise<ExecutionResult> {
  let document: DocumentNode;
  try {
    document = parse(r.source, { maxLexicalTokens: GRAPHQL_LIMITS.maxTokens });
  } catch (e) {
    if (e instanceof GraphQLError) return { errors: [e] };
    throw e;
  }
  const errors = [...limitErrors(document), ...validate(r.schema, document, specifiedRules)];
  if (errors.length > 0) return { errors };
  return execute({ schema: r.schema, document, rootValue: r.rootValue, variableValues: r.variableValues, operationName: r.operationName });
}

/**
 * What a client sees of an error: query and command errors as they are; anything unexpected as a
 * generic message, logged in full on the server.
 */
export function publicErrors(errors: readonly GraphQLError[], log: (e: unknown) => void): Record<string, unknown>[] {
  return errors.map((e) => {
    const cause = e.cause;
    if (cause === undefined || cause instanceof GraphQLError)
      return { message: e.message, ...(e.path ? { path: e.path } : {}), extensions: {} };
    if (cause instanceof DomainError) return { message: e.message, path: e.path, extensions: { code: cause.code } };
    log(cause);
    return { message: 'Something went wrong; it has been logged', path: e.path, extensions: { code: 'INTERNAL' } };
  });
}
