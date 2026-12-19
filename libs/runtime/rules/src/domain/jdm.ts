import { z } from 'zod';

/**
 * Decision models in the JSON Decision Model (JDM) graph format used by ZEN: nodes joined by edges.
 * Supported nodes: input, output, decision table, expression and switch. Cells are ZEN expressions
 * (unary for table inputs, standard for outputs and expression nodes).
 *
 * Interpreter semantics (documented in docs/adr/0007-rules-runtime.md):
 * - A node's input is the deep merge of the outputs of its active parents.
 * - Decision table: input cells are unary expressions tested against the column's `field` value
 *   (`$`); an empty cell matches anything. Output cells are standard expressions written to the
 *   column's `field` path. `first` returns one object, `collect` an array. `outputPath` places the
 *   result under a key; without it an object result is merged into the node output.
 * - Expression node: expressions run in order; each can read earlier results through `$`.
 * - Switch node: edges leaving it carry `sourceHandle` = statement id; only matching branches run.
 * - `passThrough: true` merges the node's input into its output.
 */

const columnSchema = z.object({ id: z.string().min(1), name: z.string().optional(), field: z.string().optional() });

export const decisionTableContentSchema = z.object({
  hitPolicy: z.enum(['first', 'collect']),
  inputs: z.array(columnSchema),
  outputs: z.array(columnSchema.extend({ field: z.string().min(1) })),
  rules: z.array(z.record(z.string(), z.string())),
  outputPath: z.string().optional(),
  passThrough: z.boolean().optional(),
});

export const expressionContentSchema = z.object({
  expressions: z.array(z.object({ id: z.string().optional(), key: z.string().min(1), value: z.string() })),
  outputPath: z.string().optional(),
  passThrough: z.boolean().optional(),
});

export const switchContentSchema = z.object({
  hitPolicy: z.enum(['first', 'collect']).optional(),
  statements: z.array(z.object({ id: z.string().min(1), condition: z.string() })),
});

export const jdmNodeSchema = z.discriminatedUnion('type', [
  z.object({ id: z.string().min(1), name: z.string().optional(), type: z.literal('inputNode') }),
  z.object({ id: z.string().min(1), name: z.string().optional(), type: z.literal('outputNode') }),
  z.object({ id: z.string().min(1), name: z.string().optional(), type: z.literal('decisionTableNode'), content: decisionTableContentSchema }),
  z.object({ id: z.string().min(1), name: z.string().optional(), type: z.literal('expressionNode'), content: expressionContentSchema }),
  z.object({ id: z.string().min(1), name: z.string().optional(), type: z.literal('switchNode'), content: switchContentSchema }),
]);

export const jdmEdgeSchema = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1),
  targetId: z.string().min(1),
  sourceHandle: z.string().optional(),
});

export const decisionModelSchema = z.object({
  nodes: z.array(jdmNodeSchema).min(2),
  edges: z.array(jdmEdgeSchema),
});

export type DecisionModel = z.infer<typeof decisionModelSchema>;
export type JdmNode = z.infer<typeof jdmNodeSchema>;
export type JdmEdge = z.infer<typeof jdmEdgeSchema>;
export type DecisionTableContent = z.infer<typeof decisionTableContentSchema>;
export type ExpressionContent = z.infer<typeof expressionContentSchema>;
