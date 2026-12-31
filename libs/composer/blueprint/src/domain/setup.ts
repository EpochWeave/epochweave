import { fieldTypeSchema, type FieldProps } from '@ew/shared/contracts';
import { keyOf, sameName } from './keys';
import type { RuleField } from './rules';

/** An object as the rest of the blueprint names it: one it describes, or one the workspace has. */
export interface NamedObject {
  readonly key: string;
  readonly name: string;
  readonly plural: string;
  /** With its status, when it has one. */
  readonly fields: readonly RuleField[];
  readonly titleField?: string;
  readonly moves: readonly { readonly name: string; readonly event: string }[];
}

export interface FoundField {
  /** The way to it from the record: "due", "customer.phone". */
  readonly path: string;
  readonly field: RuleField;
}

const STAGE_WORDS = ['status', 'stage', 'stages'];

/** Finds what people's names stand for. What is not there is a problem, never a guess. */
export class Setup {
  constructor(
    private readonly objects: readonly NamedObject[],
    private readonly problems: string[],
  ) {}

  object(name: string, where: string): NamedObject | undefined {
    const hit = this.objects.find((o) => sameName(o.name, name) || sameName(o.plural, name) || o.key === name);
    if (!hit) this.problem(where, `there is no object "${name}"`);
    return hit;
  }

  byKey(key: string | undefined): NamedObject | undefined {
    return this.objects.find((o) => o.key === key);
  }

  fieldNamed(o: NamedObject, name: string): RuleField | undefined {
    return (
      o.fields.find((f) => sameName(f.name, name) || f.key === name) ??
      (STAGE_WORDS.some((w) => sameName(w, name)) ? o.fields.find((f) => f.type === 'status') : undefined)
    );
  }

  /** A field, or one of a record it links to: "Due", "Customer.Phone". */
  field(o: NamedObject, name: string, where: string, links = 1): FoundField | undefined {
    const own = this.fieldNamed(o, name);
    if (own) return { path: own.key, field: own };
    const [first = '', ...rest] = name.split('.');
    if (rest.length === 0 || rest.length > links) {
      this.problem(where, rest.length === 0 ? `${o.name} has no field "${name}"` : `"${name}" follows more links than it can here`);
      return undefined;
    }
    const link = this.fieldNamed(o, first);
    const target = link?.type === 'relation' ? this.byKey(link.target) : undefined;
    if (!link || !target) {
      this.problem(where, `${o.name} has no link field "${first}"`);
      return undefined;
    }
    const end = this.field(target, rest.join('.'), where, links - 1);
    return end && { path: `${link.key}.${end.path}`, field: end.field };
  }

  /** The field of `lines` that links them to `o`. */
  linkBetween(lines: NamedObject, o: NamedObject, where: string): RuleField | undefined {
    const links = lines.fields.filter((f) => f.type === 'relation' && f.target === o.key);
    if (links.length === 0) this.problem(where, `${lines.plural} have no field that links them to ${o.name}`);
    return links[0];
  }

  fieldsOf = (key: string): FieldProps[] =>
    (this.byKey(key)?.fields ?? []).flatMap((f) => {
      const type = fieldTypeSchema.safeParse(f.type);
      if (!type.success) return [];
      return [
        {
          object: key,
          key: f.key,
          label: f.name,
          type: type.data,
          ...(f.target !== undefined ? { target: f.target } : {}),
          ...(f.parent === true ? { parent: true } : {}),
          ...(f.currency !== undefined ? { currency: f.currency } : {}),
        },
      ];
    });

  problem(where: string, what: string): void {
    this.problems.push(`${where}: ${what}`);
  }
}

/** Ids for new components, away from those the workspace has. */
export function freshIds(taken: ReadonlySet<string>): (kind: string, name: string) => string {
  const used = new Set(taken);
  return (kind, name) => {
    const base = `${kind}:custom.${keyOf(name) || kind}`;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}${String(n)}`;
    used.add(id);
    return id;
  };
}
