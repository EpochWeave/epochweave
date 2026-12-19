import type { DecisionModel } from '../domain/jdm';

/**
 * Plain-sentence rendering of decision models, so owners can read what a rule does.
 * "If Grade is greater than 3 and Kind is "manager", then Code is "HOUSING" and Rate (bp) is 1500."
 */
export function describeCondition(subject: string, cell: string): string {
  const c = cell.trim();
  if (c === '') return '';
  const range = /^\[\s*([^.\]]+)\s*\.\.\s*([^\]]+)\s*\]$/.exec(c);
  if (range) return `${subject} is between ${range[1]?.trim() ?? ''} and ${range[2]?.trim() ?? ''}`;
  const cmp = /^(>=|<=|>|<|==|!=)\s*(.+)$/.exec(c);
  if (cmp) {
    const words: Record<string, string> = {
      '>=': 'at least',
      '<=': 'at most',
      '>': 'greater than',
      '<': 'less than',
      '==': 'equal to',
      '!=': 'not equal to',
    };
    return `${subject} is ${words[cmp[1] ?? '=='] ?? cmp[1] ?? ''} ${cmp[2] ?? ''}`;
  }
  const list = c.split(',').map((s) => s.trim());
  if (list.length > 1) return `${subject} is ${list.slice(0, -1).join(', ')} or ${list.at(-1) ?? ''}`;
  return `${subject} is ${c}`;
}

export function describeDecision(model: DecisionModel): string[] {
  const sentences: string[] = [];
  for (const node of model.nodes) {
    if (node.type === 'decisionTableNode') {
      const c = node.content;
      const title = node.name ?? 'Table';
      c.rules.forEach((rule, i) => {
        const conds = c.inputs.map((col) => describeCondition(col.name ?? col.field ?? 'value', rule[col.id] ?? '')).filter((s) => s !== '');
        const outs = c.outputs.map((col) => ((rule[col.id] ?? '').trim() === '' ? '' : `${col.name ?? col.field} is ${(rule[col.id] ?? '').trim()}`)).filter((s) => s !== '');
        const when = conds.length > 0 ? `If ${conds.join(' and ')}, then ` : c.hitPolicy === 'collect' ? 'Always: ' : 'Otherwise: ';
        sentences.push(`${title} #${i + 1}: ${when}${outs.join(' and ')}.`);
      });
    } else if (node.type === 'expressionNode') {
      for (const e of node.content.expressions) sentences.push(`${node.name ?? 'Calculation'}: ${e.key} = ${e.value}.`);
    } else if (node.type === 'switchNode') {
      for (const s of node.content.statements) sentences.push(`${node.name ?? 'Branch'}: ${s.condition.trim() === '' ? 'otherwise' : `when ${s.condition}`} take branch ${s.id}.`);
    }
  }
  return sentences;
}
