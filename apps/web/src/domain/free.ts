import type { Capacity } from '@ew/shared/contracts';

/** What is asked about a record's lines to say how many of each thing are free (ADR 0049). */
export interface FreeQuestion {
  readonly object: string;
  readonly resources: readonly string[];
  readonly from: string | null;
  readonly to: string | null;
  readonly without: string;
}

/** How many there are of a thing, and how many nobody else takes in the period. */
export interface FreeThing {
  readonly resource: string;
  readonly limit: number;
  readonly free: number;
}

const MOST_ASKED = 200;

/** The question for the lines of a record, or nothing when they take nothing or its period is not known yet. */
export function freeQuestion(
  object: string,
  capacity: Capacity | undefined,
  via: string,
  record: { readonly id: string; readonly values: Readonly<Record<string, unknown>> },
  resources: readonly unknown[],
): FreeQuestion | undefined {
  const day = (path: string): string | undefined => {
    const [link, key] = path.split('.');
    const value = link === via && key !== undefined ? record.values[key] : undefined;
    return typeof value === 'string' ? value : undefined;
  };
  const ids = [...new Set(resources.filter((r): r is string => typeof r === 'string' && r !== ''))].sort().slice(0, MOST_ASKED);
  const from = capacity && day(capacity.from);
  const to = capacity && day(capacity.to);
  if (from === undefined || to === undefined || to < from || ids.length === 0) return undefined;
  return { object, resources: ids, from, to, without: record.id };
}

/** Whether the record's status already takes the things, and will until its period ends. */
export function takesNow(capacity: Capacity | undefined, values: Readonly<Record<string, unknown>>): boolean {
  if (!capacity?.while) return false;
  const status = String(values[capacity.while.field.split('.').at(-1) ?? '']);
  return capacity.while.in.includes(status) && capacity.openWhile?.includes(status) !== true;
}
