import { buildSchema, GraphQLError } from 'graphql';
import { describe, expect, it } from 'vitest';
import { DomainError } from '@ew/shared/utils';
import { GRAPHQL_LIMITS, publicErrors, runGraphql } from '../src/http/graphql-limits';

const schema = buildSchema(`
  type Node { id: ID!, name: String, parent: Node }
  type Query { node(id: ID!): Node, boom: String, refused: String }
`);
const parent = (): Record<string, unknown> => ({ id: 'n', name: 'Node', parent });
const rootValue = {
  node: () => parent(),
  boom: () => {
    throw new Error('relation "ew.secret" does not exist');
  },
  refused: () => {
    throw new DomainError('FORBIDDEN', 'You cannot read this');
  },
};
const run = (source: string) => runGraphql({ schema, source, rootValue, variableValues: null, operationName: null });
const nested = (levels: number): string => `{ node(id: "n") ${'{ parent '.repeat(levels - 2)}{ id }${' }'.repeat(levels - 2)} }`;

describe('GraphQL request limits', () => {
  it('runs queries inside the depth limit and refuses deeper ones before resolving anything', async () => {
    expect((await run(nested(GRAPHQL_LIMITS.maxDepth))).errors).toBeUndefined();
    const deep = await run(nested(GRAPHQL_LIMITS.maxDepth + 1));
    expect(deep.data).toBeUndefined();
    expect(deep.errors?.[0]?.message).toMatch(/nested 9 levels deep/);
  });

  it('counts fields through aliases and fragments', async () => {
    const aliases = Array.from({ length: 160 }, (_, i) => `a${String(i)}: node(id: "n") { id }`).join(' ');
    expect((await run(`{ ${aliases} }`)).errors?.[0]?.message).toMatch(/asks for 320 fields/);
    const viaFragment = await run(
      `fragment Deep on Node { parent { parent { parent { parent { parent { parent { parent { id } } } } } } } } { node(id: "n") { ...Deep } }`,
    );
    expect(viaFragment.errors?.[0]?.message).toMatch(/nested 9 levels deep/);
  });

  it('refuses oversized documents while parsing, and still reports fragment cycles', async () => {
    const big = await run(`{ ${'node(id: "n") { id } '.repeat(1000)} }`);
    expect(big.errors?.[0]?.message).toMatch(/more than 5000 tokens/);
    const cycle = await run('fragment A on Node { parent { ...A } } { node(id: "n") { ...A } }');
    expect(cycle.errors?.some((e) => /Cannot spread fragment "A" within itself/.test(e.message))).toBe(true);
  });

  it('shows command errors with their code and hides unexpected ones', async () => {
    const out = await run('{ boom refused }');
    const logged: unknown[] = [];
    const shown = publicErrors(out.errors ?? [], (e) => logged.push(e));
    expect(shown).toEqual([
      { message: 'Something went wrong; it has been logged', path: ['boom'], extensions: { code: 'INTERNAL' } },
      { message: 'You cannot read this', path: ['refused'], extensions: { code: 'FORBIDDEN' } },
    ]);
    expect(logged).toHaveLength(1);
    expect(publicErrors([new GraphQLError('Syntax Error: Unexpected "}"')], () => undefined)).toEqual([
      { message: 'Syntax Error: Unexpected "}"', extensions: {} },
    ]);
  });
});
