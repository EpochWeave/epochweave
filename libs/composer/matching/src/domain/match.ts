import { keyOf, sameName, type Blueprint, type Decision, type ExistingObject } from '@ew/composer/blueprint';

export interface MatchCandidate {
  readonly object: string;
  readonly label: string;
  /** 0 to 1: how alike the names and fields are. */
  readonly score: number;
  readonly sharedFields: readonly string[];
}

export interface MatchSuggestion {
  readonly name: string;
  readonly suggestion: Decision;
  readonly reason: string;
  readonly candidates: readonly MatchCandidate[];
}

const words = (s: string): Set<string> =>
  new Set(
    keyOf(s, 200)
      .replace(/([A-Z])/g, ' $1')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      // "leases" and "lease" are the same word.
      .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)),
  );

function likeness(a: string, b: string): number {
  if (sameName(a, b)) return 1;
  const x = words(a);
  const y = words(b);
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared === 0 ? 0 : shared / new Set([...x, ...y]).size;
}

/** Above this score the suggestion is to add to the existing object rather than make another. */
export const REUSE_AT = 0.75;

/**
 * For each object of a blueprint, the existing objects it may duplicate and a suggestion: reuse
 * the existing one (only missing fields are added) or create a new one. Deterministic: it compares
 * names and field names; people decide.
 */
export function suggestMatches(bp: Blueprint, existing: readonly ExistingObject[]): MatchSuggestion[] {
  return bp.objects.map((o) => {
    const candidates = existing
      .map((e) => {
        const name = Math.max(
          likeness(o.name, e.labelSingular),
          likeness(o.plural, e.labelPlural),
          likeness(o.name, e.key.split('.').at(-1) ?? ''),
        );
        const sharedFields = o.fields
          .filter((f) => e.fields.some((x) => sameName(x.label, f.name) || x.key === keyOf(f.name)))
          .map((f) => f.name);
        const fields = o.fields.length === 0 ? 0 : sharedFields.length / o.fields.length;
        return { object: e.key, label: e.labelPlural, score: Math.round((0.7 * name + 0.3 * fields) * 100) / 100, sharedFields };
      })
      .filter((c) => c.score >= 0.3)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    const [first] = candidates;
    // One name is one thing: a described Vehicle is the Vehicle there is, however few fields were named again.
    const same = existing.find((e) => sameName(o.name, e.labelSingular));
    const best = candidates.find((c) => c.object === same?.key) ?? first;
    if (best && (best.score >= REUSE_AT || best.object === same?.key))
      return {
        name: o.name,
        suggestion: { action: 'reuse', object: best.object },
        reason: `The workspace already has ${best.label}${best.sharedFields.length > 0 ? ` with ${String(best.sharedFields.length)} of these fields` : ''}; add the missing fields to it instead of making another`,
        candidates,
      };
    return {
      name: o.name,
      suggestion: { action: 'create' },
      reason: best ? `${best.label} looks a little alike, but not enough to assume it is the same` : 'Nothing like it exists yet',
      candidates,
    };
  });
}
