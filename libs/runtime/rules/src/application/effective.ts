/**
 * Effective-dated rule selection. Rules in a `group` (e.g. a statutory table) carry
 * `effectiveFrom`/`effectiveTo` (inclusive ISO dates). A calculation for a date uses the rules in
 * force on that date, so old records recalculate with the rules of their time.
 */
export interface EffectiveRule {
  readonly id: string;
  readonly group?: string | undefined;
  readonly effectiveFrom?: string | undefined;
  readonly effectiveTo?: string | undefined;
  readonly enabled?: boolean | undefined;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isInForce(rule: EffectiveRule, date: string): boolean {
  if (!ISO_DATE.test(date)) throw new Error(`Expected an ISO date, got ${date}`);
  if (rule.enabled === false) return false;
  if (rule.effectiveFrom !== undefined && date < rule.effectiveFrom) return false;
  if (rule.effectiveTo !== undefined && date > rule.effectiveTo) return false;
  return true;
}

/** All enabled rules of a group in force on `date`, ordered by id for determinism. */
export function rulesInForce<R extends EffectiveRule>(rules: readonly R[], group: string, date: string): R[] {
  return rules.filter((r) => r.group === group && isInForce(r, date)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The single version of a group in force on `date`: the one with the latest `effectiveFrom` not
 * after the date (a new version supersedes the previous from its start date). Ties are an error.
 */
export function versionInForce<R extends EffectiveRule>(rules: readonly R[], group: string, date: string): R | undefined {
  const candidates = rulesInForce(rules, group, date);
  if (candidates.length === 0) return undefined;
  const sorted = [...candidates].sort((a, b) => (b.effectiveFrom ?? '').localeCompare(a.effectiveFrom ?? ''));
  const [first, second] = sorted;
  if (first && second && (first.effectiveFrom ?? '') === (second.effectiveFrom ?? '')) {
    throw new Error(`Two versions of ${group} start on ${first.effectiveFrom ?? '(no date)'}: ${first.id}, ${second.id}`);
  }
  return first;
}
