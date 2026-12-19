/**
 * Small builders for decision models, so module authors write readable data instead of raw graphs.
 * The output is plain JSON (stored in metadata, edited in the UI, proposed by AI).
 */

export interface TableColumn {
  id: string;
  name: string;
  field: string;
}

export interface TableSpec {
  name: string;
  hitPolicy: 'first' | 'collect';
  outputPath?: string;
  inputs: TableColumn[];
  outputs: TableColumn[];
  /** One object per row: column id -> ZEN expression text ("" = any). */
  rows: Record<string, string>[];
}

export interface ExpressionSpec {
  name: string;
  outputPath?: string;
  expressions: { key: string; value: string }[];
}

type NodeSpec = ({ kind: 'table' } & TableSpec) | ({ kind: 'expressions' } & ExpressionSpec);

/** Input -> each node in parallel -> output. Covers most parameter and calculation rules. */
export function parallelDecision(nodes: NodeSpec[]): Record<string, unknown> {
  const jdmNodes: Record<string, unknown>[] = [{ id: 'input', type: 'inputNode', name: 'Input' }];
  const edges: Record<string, unknown>[] = [];
  nodes.forEach((n, i) => {
    const id = `n${i + 1}`;
    if (n.kind === 'table') {
      jdmNodes.push({
        id,
        type: 'decisionTableNode',
        name: n.name,
        content: {
          hitPolicy: n.hitPolicy,
          ...(n.outputPath !== undefined ? { outputPath: n.outputPath } : {}),
          inputs: n.inputs,
          outputs: n.outputs,
          rules: n.rows,
        },
      });
    } else {
      jdmNodes.push({
        id,
        type: 'expressionNode',
        name: n.name,
        content: { ...(n.outputPath !== undefined ? { outputPath: n.outputPath } : {}), expressions: n.expressions },
      });
    }
    edges.push({ id: `e-in-${id}`, sourceId: 'input', targetId: id });
    edges.push({ id: `e-${id}-out`, sourceId: id, targetId: 'output' });
  });
  jdmNodes.push({ id: 'output', type: 'outputNode', name: 'Output' });
  return { nodes: jdmNodes, edges };
}
