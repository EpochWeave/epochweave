import { decisionModelSchema, type DecisionModel, type DecisionTableContent, type ExpressionContent, type JdmNode } from '../domain/jdm';
import { deepMerge, getPath, isObject, setPath, type JsonObject } from '../domain/paths';
import { RuleEvaluationError, type ExpressionBackend } from './expression-backend';

export interface NodeTrace {
  readonly nodeId: string;
  readonly name: string;
  readonly input: JsonObject;
  readonly output: unknown;
  /** Decision tables: indexes of matched rows. */
  readonly matched?: number[];
}

export interface DecisionResult {
  readonly result: JsonObject;
  readonly trace: NodeTrace[];
}

/** Parse untrusted JSON into a decision model (throws a readable error). */
export function parseDecisionModel(raw: unknown): DecisionModel {
  const parsed = decisionModelSchema.safeParse(raw);
  if (!parsed.success) throw new RuleEvaluationError(`Invalid decision model: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const model = parsed.data;
  const ids = new Set(model.nodes.map((n) => n.id));
  for (const e of model.edges) {
    if (!ids.has(e.sourceId) || !ids.has(e.targetId)) throw new RuleEvaluationError(`Edge ${e.id} references a missing node`);
  }
  if (model.nodes.filter((n) => n.type === 'inputNode').length !== 1) throw new RuleEvaluationError('A decision model needs exactly one input node');
  if (!model.nodes.some((n) => n.type === 'outputNode')) throw new RuleEvaluationError('A decision model needs an output node');
  topoOrder(model);
  return model;
}

function topoOrder(model: DecisionModel): JdmNode[] {
  const indeg = new Map(model.nodes.map((n) => [n.id, 0]));
  for (const e of model.edges) indeg.set(e.targetId, (indeg.get(e.targetId) ?? 0) + 1);
  const queue = model.nodes.filter((n) => indeg.get(n.id) === 0);
  const order: JdmNode[] = [];
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  while (queue.length > 0) {
    const n = queue.shift();
    if (n === undefined) break;
    order.push(n);
    for (const e of model.edges.filter((x) => x.sourceId === n.id)) {
      const d = (indeg.get(e.targetId) ?? 0) - 1;
      indeg.set(e.targetId, d);
      const t = byId.get(e.targetId);
      if (d === 0 && t) queue.push(t);
    }
  }
  if (order.length !== model.nodes.length) throw new RuleEvaluationError('Decision model graph has a cycle');
  return order;
}

function evalStandard(backend: ExpressionBackend, expr: string, ctx: JsonObject, nodeId: string): unknown {
  try {
    return backend.standard(expr, ctx);
  } catch (e) {
    throw new RuleEvaluationError(`Expression failed in node ${nodeId}: ${e instanceof Error ? e.message : String(e)}`, nodeId, expr);
  }
}

function evalUnary(backend: ExpressionBackend, expr: string, ctx: JsonObject, nodeId: string): boolean {
  try {
    return backend.unary(expr, ctx);
  } catch (e) {
    throw new RuleEvaluationError(`Condition failed in node ${nodeId}: ${e instanceof Error ? e.message : String(e)}`, nodeId, expr);
  }
}

function runTable(c: DecisionTableContent, input: JsonObject, backend: ExpressionBackend, nodeId: string): { out: unknown; matched: number[] } {
  const rows: JsonObject[] = [];
  const matched: number[] = [];
  for (const [i, rule] of c.rules.entries()) {
    let ok = true;
    for (const col of c.inputs) {
      const cell = (rule[col.id] ?? '').trim();
      if (cell === '') continue;
      const pass =
        col.field !== undefined && col.field !== ''
          ? evalUnary(backend, cell, { ...input, $: getPath(input, col.field) ?? null }, nodeId)
          : evalStandard(backend, cell, input, nodeId) === true;
      if (!pass) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const row: JsonObject = {};
    for (const col of c.outputs) {
      const cell = (rule[col.id] ?? '').trim();
      if (cell === '') continue;
      setPath(row, col.field, evalStandard(backend, cell, input, nodeId));
    }
    rows.push(row);
    matched.push(i);
    if (c.hitPolicy === 'first') break;
  }
  return { out: c.hitPolicy === 'first' ? (rows[0] ?? {}) : rows, matched };
}

function runExpressions(c: ExpressionContent, input: JsonObject, backend: ExpressionBackend, nodeId: string): JsonObject {
  const result: JsonObject = {};
  for (const e of c.expressions) {
    setPath(result, e.key, evalStandard(backend, e.value, { ...input, $: result }, nodeId));
  }
  return result;
}

function place(out: unknown, outputPath: string | undefined, input: JsonObject, passThrough: boolean | undefined, nodeId: string): JsonObject {
  let placed: JsonObject;
  if (outputPath !== undefined && outputPath !== '') {
    placed = {};
    setPath(placed, outputPath, out);
  } else if (isObject(out)) {
    placed = out;
  } else {
    throw new RuleEvaluationError(`Node ${nodeId} returns a list; give it an outputPath`, nodeId);
  }
  return passThrough === true ? deepMerge(input, placed) : placed;
}

/**
 * Evaluate a decision model against an input. Deterministic for a given backend; both backends
 * must give identical results.
 */
export function evaluateDecision(model: DecisionModel, input: JsonObject, backend: ExpressionBackend): DecisionResult {
  const order = topoOrder(model);
  const outputs = new Map<string, JsonObject>();
  /** Switch nodes: which statement handles fired. */
  const firedHandles = new Map<string, Set<string>>();
  const trace: NodeTrace[] = [];
  let final: JsonObject = {};

  for (const node of order) {
    const incoming = model.edges.filter((e) => e.targetId === node.id);
    let nodeInput: JsonObject;
    if (node.type === 'inputNode') {
      nodeInput = input;
    } else {
      const active = incoming.filter((e) => {
        if (!outputs.has(e.sourceId)) return false;
        const fired = firedHandles.get(e.sourceId);
        return fired === undefined || (e.sourceHandle !== undefined && fired.has(e.sourceHandle));
      });
      if (active.length === 0) continue; // not reached (e.g. a switch branch that did not fire)
      nodeInput = active.reduce<JsonObject>((acc, e) => deepMerge(acc, outputs.get(e.sourceId) ?? {}), {});
    }

    let output: JsonObject;
    let matched: number[] | undefined;
    switch (node.type) {
      case 'inputNode':
        output = input;
        break;
      case 'outputNode':
        output = nodeInput;
        final = deepMerge(final, nodeInput);
        break;
      case 'decisionTableNode': {
        const r = runTable(node.content, nodeInput, backend, node.id);
        matched = r.matched;
        output = place(r.out, node.content.outputPath, nodeInput, node.content.passThrough, node.id);
        break;
      }
      case 'expressionNode':
        output = place(runExpressions(node.content, nodeInput, backend, node.id), node.content.outputPath, nodeInput, node.content.passThrough, node.id);
        break;
      case 'switchNode': {
        const fired = new Set<string>();
        for (const s of node.content.statements) {
          const cond = s.condition.trim();
          if (cond === '' || evalStandard(backend, cond, nodeInput, node.id) === true) {
            fired.add(s.id);
            if ((node.content.hitPolicy ?? 'first') === 'first') break;
          }
        }
        firedHandles.set(node.id, fired);
        output = nodeInput;
        break;
      }
    }
    outputs.set(node.id, output);
    trace.push({ nodeId: node.id, name: node.name ?? node.type, input: nodeInput, output, ...(matched ? { matched } : {}) });
  }
  return { result: final, trace };
}
