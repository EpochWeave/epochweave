import type { ResolvedComponent } from '@ew/platform/layering';
import type { GroupsStepShape, EngineType, FieldProps } from '@ew/shared/contracts';

/** What formulas in a workflow can see. */

/** The variables formulas can see, with their engine types. */
export class Scope {
  constructor(
    readonly types: Readonly<Record<string, EngineType>>,
    readonly values: Readonly<Record<string, unknown>>,
  ) {}

  with(name: string, type: EngineType | undefined, value: unknown): Scope {
    if (type === undefined) return this;
    return new Scope({ ...this.types, [name]: type }, { ...this.values, [name]: value });
  }
}

export function fieldsOf(components: ReadonlyMap<string, ResolvedComponent>, object: string): FieldProps[] {
  return [...components.values()]
    .filter((c) => c.type === 'field' && c.props['object'] === object)
    .map((c) => c.props as unknown as FieldProps);
}

/** Record JSON as formulas see it: values plus id. */
export function asVariable(r: unknown): Record<string, unknown> {
  const rec = r as { id: string; version?: number; values: Record<string, unknown> };
  // Numbers are exact decimal text in formulas.
  return { ...rec.values, id: rec.id, ...(rec.version !== undefined ? { version: String(rec.version) } : {}) };
}

/** One group as a workflow variable: group values by name, sums as exact decimals or money, count. */
export function groupVariable(
  r: { keys: unknown[]; sums: Record<string, string | null>; currencies: Record<string, string | null>; count: number },
  shape: GroupsStepShape,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  shape.groupBy.forEach((g, i) => (out[g.as] = r.keys[i] ?? null));
  for (const s of shape.sums) {
    const amount = r.sums[s] ?? null;
    const currency = r.currencies[s] ?? null;
    out[s] = amount === null ? null : currency !== null ? { amount, currency } : amount;
  }
  out['count'] = String(r.count);
  return out;
}
