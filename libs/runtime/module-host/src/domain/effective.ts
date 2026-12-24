/** Effective-date selection for versioned components. Dates are ISO "YYYY-MM-DD", compared as text. */
export interface Dated {
  readonly effectiveFrom: string | undefined;
  readonly effectiveTo: string | undefined;
}

export function inForceOn<T extends Dated>(items: readonly T[], date: string): T[] {
  return items.filter(
    (i) => (i.effectiveFrom === undefined || i.effectiveFrom <= date) && (i.effectiveTo === undefined || date <= i.effectiveTo),
  );
}

/** The latest version starting on or before `date`; undated versions rank lowest. */
export function latestInForce<T extends Dated>(items: readonly T[], date: string): T | undefined {
  let best: T | undefined;
  for (const i of inForceOn(items, date)) {
    if (best === undefined || (i.effectiveFrom ?? '') > (best.effectiveFrom ?? '')) best = i;
  }
  return best;
}
