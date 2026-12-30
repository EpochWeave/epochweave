import type { ResolvedComponent } from '@ew/platform/layering';
import { linkedReads, recordEngineType, type GroupsStepShape, type EngineType, type FieldProps } from '@ew/shared/contracts';

/** What formulas in a workflow can see. */

/** How formulas follow links: what each object has, and a record by its id as the person the run acts for sees it. */
export interface Links {
  readonly fieldsOf: (object: string) => readonly FieldProps[];
  readonly read: (object: string, id: string) => Promise<Record<string, unknown> | null>;
}

/** The variables formulas can see, with their engine types. */
export class Scope {
  constructor(
    readonly types: Readonly<Record<string, EngineType>>,
    readonly values: Readonly<Record<string, unknown>>,
    /** The object of each variable that is a record, or a list of records. */
    readonly objects: Readonly<Record<string, string>> = {},
    readonly links?: Links,
  ) {}

  with(name: string, type: EngineType | undefined, value: unknown, object?: string): Scope {
    if (type === undefined) return this;
    // A new variable hides an older one of the same name, and what that one was a record of.
    const { [name]: _hidden, ...others } = this.objects;
    return new Scope(
      { ...this.types, [name]: type },
      { ...this.values, [name]: value },
      object !== undefined ? { ...others, [name]: object } : others,
      this.links,
    );
  }

  /** A formula with the linked records it reads as variables: their types now, their values when asked for. */
  following(formula: string): { formula: string; types: Scope['types']; values: () => Promise<Scope['values']> } {
    const { links } = this;
    if (!links) return { formula, types: this.types, values: () => Promise.resolve(this.values) };
    const records = Object.fromEntries(
      Object.entries(this.objects).filter(([name]) => {
        const type = this.types[name];
        return typeof type === 'object' && 'record' in type;
      }),
    );
    const linked = linkedReads(formula, records, links.fieldsOf);
    return {
      formula: linked.formula,
      types: { ...this.types, ...Object.fromEntries(linked.reads.map((r) => [r.name, recordEngineType(links.fieldsOf(r.object))])) },
      values: async () => {
        const values: Record<string, unknown> = { ...this.values };
        for (const r of linked.reads) {
          const id = (values[r.from] as Record<string, unknown> | null | undefined)?.[r.link];
          values[r.name] = typeof id === 'string' ? await links.read(r.object, id) : null;
        }
        return values;
      },
    };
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
