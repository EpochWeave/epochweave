import type { SequenceSpec } from '@ew/shared/contracts';

/**
 * A sequence pattern applied to a record (ADR 0021): {YYYY}, {YY} and {MM} come from `day`
 * (YYYY-MM-DD), {<field>} from the record's values, and the number run {#...} is the counter,
 * padded to its width. The prefix (everything but the number) names the counter, so a pattern with
 * {YYYY} restarts every year and one with {journalCode} counts per journal.
 */
export function sequenceFormat(
  spec: SequenceSpec,
  values: Readonly<Record<string, unknown>>,
  day: string,
): { prefix: string; render: (n: number) => string } {
  const parts = spec.pattern.split(/(\{[^}]+\})/).filter((x) => x !== '');
  const fixed = (token: string): string => {
    if (token === 'YYYY') return day.slice(0, 4);
    if (token === 'YY') return day.slice(2, 4);
    if (token === 'MM') return day.slice(5, 7);
    const v = values[token];
    return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
  };
  let width = 1;
  const rendered = parts.map((p) => {
    const m = /^\{([^}]+)\}$/.exec(p);
    if (!m) return p;
    const token = m[1] ?? '';
    if (/^#+$/.test(token)) {
      width = token.length;
      return null;
    }
    return fixed(token);
  });
  const prefix = rendered.map((r) => r ?? '#').join('');
  return { prefix, render: (n) => rendered.map((r) => r ?? String(n).padStart(width, '0')).join('') };
}
