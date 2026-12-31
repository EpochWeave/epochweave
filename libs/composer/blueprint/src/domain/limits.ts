import type { Capacity } from '@ew/shared/contracts';
import type { BlueprintLimit } from './blueprint';
import { sameName } from './keys';
import type { NamedObject, Setup } from './setup';

const NUMBERS = new Set(['integer', 'decimal']);

/** What an object's records take of something there is only so much of, as the platform counts it. */
export function compileLimit(l: BlueprintLimit, o: NamedObject, setup: Setup): Capacity | undefined {
  const where = `${o.name}, limited`;
  const link = setup.fieldNamed(o, l.what);
  const taken = link?.type === 'relation' ? setup.byKey(link.target) : undefined;
  if (!link || !taken) {
    setup.problem(where, `${o.name} has no link field "${l.what}"`);
    return undefined;
  }
  const limit = l.outOf === undefined ? undefined : setup.fieldNamed(taken, l.outOf);
  if (l.outOf !== undefined && (!limit || !NUMBERS.has(limit.type))) {
    setup.problem(where, `${taken.name} has no number field "${l.outOf}"`);
    return undefined;
  }
  const quantity = l.quantity === undefined ? undefined : setup.fieldNamed(o, l.quantity);
  if (l.quantity !== undefined && (!quantity || !NUMBERS.has(quantity.type))) {
    setup.problem(where, `${o.name} has no number field "${l.quantity}"`);
    return undefined;
  }
  const from = setup.field(o, l.from, where);
  const to = setup.field(o, l.to, where);
  if (!from || !to) return undefined;

  // Its own stage decides, or else that of the record that has the dates or that it is part of.
  const own = o.fields.find((f) => f.type === 'status');
  const via = [from.path, to.path].find((p) => p.includes('.'))?.split('.')[0];
  const parent = setup.byKey(o.fields.find((f) => (via !== undefined ? f.key === via : f.parent === true))?.target);
  const parentLink = via ?? o.fields.find((f) => f.parent === true)?.key;
  const theirs = parent?.fields.find((f) => f.type === 'status');
  const status = own ?? theirs;
  const stage = (name: string): string[] => {
    const id = status?.options.find((s) => sameName(s.label, name) || s.id === name)?.id;
    if (id === undefined) setup.problem(where, `"${name}" is not a stage of ${own || !parent ? o.name : parent.name}`);
    return id === undefined ? [] : [id];
  };
  const counts = [...new Set([...(l.stages ?? []), ...(l.untilBack ?? [])].flatMap(stage))];
  const open = (l.untilBack ?? []).flatMap(stage);
  return {
    resource: link.key,
    ...(quantity ? { quantity: quantity.key } : {}),
    from: from.path,
    to: to.path,
    ...(limit ? { limit: limit.key } : {}),
    ...(status && counts.length > 0
      ? {
          while: { field: own ? own.key : `${parentLink ?? ''}.${status.key}`, in: counts },
          ...(open.length > 0 ? { openWhile: open } : {}),
        }
      : {}),
  };
}
