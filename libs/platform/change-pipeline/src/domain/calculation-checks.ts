import { fieldPropsSchema, modelPropsSchema, type ModelProps } from '@ew/shared/contracts';
import type { ResolvedComponent } from '@ew/platform/layering';
import { stableStringify } from '@ew/shared/utils';
import type { Issue } from './report';

type Components = ReadonlyMap<string, ResolvedComponent>;

interface SavedCalculation {
  readonly id: string;
  readonly object: string;
  readonly props: ModelProps;
  readonly outputs: readonly string[];
}

/** The calculations that fill fields when a record is saved. */
function savedCalculations(components: Components): SavedCalculation[] {
  return [...components.values()].flatMap((c): SavedCalculation[] => {
    if (c.type !== 'model') return [];
    const p = modelPropsSchema.safeParse(c.props);
    if (!p.success || p.data.object === undefined) return [];
    if (p.data.purpose !== 'calculation' || p.data.on !== 'save' || p.data.enabled === false) return [];
    const outputs = p.data.outputs ?? p.data.elements.filter((e) => e.kind === 'value').map((e) => e.name);
    return [{ id: c.id, object: p.data.object, props: p.data, outputs }];
  });
}

/**
 * Objects whose records must be worked out again: a calculation of theirs is new or different, or a field
 * starts being copied from a linked record.
 */
export function objectsToRecalculate(before: Components, after: Components): string[] {
  const old = new Map(savedCalculations(before).map((c) => [c.id, stableStringify(c.props)]));
  const calculated = savedCalculations(after).filter((c) => old.get(c.id) !== stableStringify(c.props));
  const copied = [...after].filter(
    ([id, c]) => c.type === 'field' && c.props['fillFrom'] !== undefined && c.props['fillFrom'] !== before.get(id)?.props['fillFrom'],
  );
  return [...new Set([...calculated.map((c) => c.object), ...copied.map(([, c]) => String(c.props['object']))])].sort();
}

/**
 * Calculations that end up needing their own result, in one record or across objects (ADR 0048): a change
 * would never stop being worked out.
 */
export function circleIssues(components: Components): Issue[] {
  const labels = new Map<string, string>();
  const objects = new Map<string, string>();
  for (const c of components.values()) {
    if (c.type === 'object') objects.set(String(c.props['key']), String(c.props['labelPlural']));
    const f = c.type === 'field' ? fieldPropsSchema.safeParse(c.props) : undefined;
    if (f?.success === true) labels.set(`${f.data.object}.${f.data.key}`, f.data.label);
  }
  const targets = new Map<string, string>();
  for (const c of components.values())
    if (c.type === 'field' && typeof c.props['target'] === 'string')
      targets.set(`${String(c.props['object'])}.${String(c.props['key'])}`, c.props['target']);
  const needs = new Map<string, { readonly on: readonly string[]; readonly model: string }>();
  for (const c of savedCalculations(components)) {
    const on = neededFields(c, targets).filter((f) => labels.has(f));
    for (const o of c.outputs) if (labels.has(`${c.object}.${o}`)) needs.set(`${c.object}.${o}`, { on, model: c.id });
  }
  const done = new Set<string>();
  const issues: Issue[] = [];
  const name = (field: string, from: string): string => {
    const [ns = '', o = ''] = field.split('.');
    const object = `${ns}.${o}`;
    return `${labels.get(field) ?? field}${from.startsWith(`${object}.`) ? '' : ` of ${objects.get(object) ?? object}`}`;
  };
  const walk = (field: string, path: readonly string[]): void => {
    const start = path.indexOf(field);
    if (start >= 0) {
      const circle = [...path.slice(start), field];
      const [first = field] = circle;
      issues.push({
        severity: 'error',
        code: 'MODEL_INVALID',
        componentId: needs.get(first)?.model ?? '',
        message: `This goes round in a circle: ${circle.map((f) => name(f, first)).join(' needs ')}`,
      });
      return;
    }
    if (done.has(field)) return;
    for (const next of needs.get(field)?.on ?? []) walk(next, [...path, field]);
    done.add(field);
  };
  for (const field of needs.keys()) walk(field, []);
  return issues;
}

/** The fields a calculation follows: its record's, those of the record it is part of, and those it adds up or filters others by. */
function neededFields(c: SavedCalculation, targets: ReadonlyMap<string, string>): string[] {
  const aggregates = c.props.aggregates ?? {};
  const own = c.props.elements.filter((e) => e.kind === 'input' && !(e.name in aggregates)).map((e) => `${c.object}.${e.name}`);
  const others = Object.values(aggregates).flatMap((a) =>
    [a.field, ...a.where.map((w) => w.field)].flatMap((f) => (f === undefined || f.includes('.') ? [] : [`${a.object}.${f}`])),
  );
  const whole = c.props.elements.flatMap((e) => {
    if (c.props.follows?.includes(e.name) !== true) return [];
    const type = e.kind === 'input' ? (e as { type?: unknown }).type : undefined;
    const record = typeof type === 'object' && type !== null && 'record' in type ? (type.record as object) : {};
    return Object.keys(record).map((k) => `${targets.get(`${c.object}.${e.name}`) ?? ''}.${k}`);
  });
  return [...own, ...others, ...whole];
}
