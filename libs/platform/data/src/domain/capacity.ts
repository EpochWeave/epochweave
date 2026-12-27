import type { Capacity } from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import type { ObjectModel } from './object-model';

type Models = ReadonlyMap<string, ObjectModel>;
type Values = Readonly<Record<string, unknown>>;

/** A field of the taking record itself, or of the record it is part of. */
export interface TakenField {
  readonly key: string;
  readonly linked: boolean;
}

/** An object's capacity (ADR 0049) with the models it speaks of. */
export interface CapacityModel {
  readonly holder: ObjectModel;
  readonly resource: { readonly via: string; readonly model: ObjectModel; readonly limit: string };
  /** The record that has the period or the status, when that is not the holder. */
  readonly parent?: { readonly via: string; readonly model: ObjectModel };
  readonly quantity?: string;
  readonly from: TakenField;
  readonly to: TakenField;
  /** The period has times: it ends at its end, where a last day is included. */
  readonly timed: boolean;
  readonly status?: { readonly field: TakenField; readonly counts: readonly string[]; readonly open: readonly string[] };
}

/** A resource asked for more than it has, at the busiest moment of the period. */
export interface Shortage {
  readonly resource: string;
  readonly title: string;
  readonly limit: number;
  readonly free: number;
  readonly wanted: number;
}

/** From when to when; nothing means without end on that side. */
export interface Period {
  readonly from: string | null;
  readonly to: string | null;
}

/** The capacity an object declares, or nothing when it has none or what it names is gone. */
export function capacityOf(models: Models, holder: ObjectModel): CapacityModel | undefined {
  const c = holder.object.capacity;
  if (!c) return undefined;
  const target = (m: ObjectModel, key: string): ObjectModel | undefined =>
    models.get(m.fields.find((f) => f.key === key && f.type === 'relation')?.target ?? '');
  const resource = target(holder, c.resource);
  const via = linkOf(c);
  const parent = via === undefined ? undefined : target(holder, via);
  if (!resource || (via !== undefined && !parent)) return undefined;
  const at = (path: string): TakenField => ({ key: path.split('.').at(-1) ?? path, linked: path.includes('.') });
  const from = at(c.from);
  const first = (from.linked ? parent : holder)?.fields.find((f) => f.key === from.key);
  return {
    holder,
    resource: { via: c.resource, model: resource, limit: c.limit },
    ...(via !== undefined && parent ? { parent: { via, model: parent } } : {}),
    ...(c.quantity !== undefined ? { quantity: c.quantity } : {}),
    from,
    to: at(c.to),
    timed: first?.type === 'datetime',
    ...(c.while ? { status: { field: at(c.while.field), counts: c.while.in, open: c.openWhile ?? [] } } : {}),
  };
}

/** The link the capacity's fields one record away go through. */
function linkOf(c: Capacity): string | undefined {
  return [c.from, c.to, c.while?.field].find((path) => path?.includes('.') === true)?.split('.')[0];
}

/**
 * Whether a save takes more than the record took before, by what it changed itself: a record that counts
 * now and did not, more of it, another resource, or a longer or other period.
 */
export function takesMore(c: CapacityModel, side: 'holder' | 'parent', before: Values | null, after: Values): boolean {
  const mine = (f: TakenField): boolean => f.linked === (side === 'parent');
  const { status } = c;
  const counts = (v: Values): boolean => !status || !mine(status.field) || status.counts.includes(String(v[status.field.key]));
  if (!counts(after)) return false;
  if (before === null || !counts(before)) return true;
  if (side === 'holder') {
    if (before[c.resource.via] !== after[c.resource.via] || before[c.parent?.via ?? ''] !== after[c.parent?.via ?? '']) return true;
    if (c.quantity !== undefined && Number(after[c.quantity] ?? 0) > Number(before[c.quantity] ?? 0)) return true;
  }
  const at = (v: Values, f: TakenField, open: number): number => (typeof v[f.key] === 'string' ? Date.parse(v[f.key] as string) : open);
  return (
    (mine(c.from) && at(after, c.from, -Infinity) < at(before, c.from, -Infinity)) ||
    (mine(c.to) && at(after, c.to, Infinity) > at(before, c.to, Infinity))
  );
}

/** The refusal of a save that takes more than there is. */
export function shortageError(c: CapacityModel, period: Period, short: readonly Shortage[], timeZone: string): DomainError {
  const [first] = short;
  const rest = short.length > 1 ? ` (and ${String(short.length - 1)} more)` : '';
  const name = first?.title === '' || first === undefined ? c.resource.model.object.labelSingular : first.title;
  const free = Math.max(0, first?.free ?? 0);
  return new DomainError(
    'CONFLICT',
    `${name}: ${String(first?.wanted ?? 0)} wanted, ${free === 0 ? 'none' : String(free)} of ${String(first?.limit ?? 0)} free ${inWords(period, c.timed ? timeZone : undefined)}${rest}`,
    { short, ...period },
  );
}

/** "from 3 Jan 2027 to 5 Jan 2027", "on 3 Jan 2027", "from 3 Jan 2027". */
function inWords({ from, to }: Period, timeZone: string | undefined): string {
  const format = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    ...(timeZone !== undefined ? { timeStyle: 'short' } : {}),
    timeZone: timeZone ?? 'UTC',
  });
  const day = (v: string): string => format.format(new Date(v));
  if (from !== null && from === to) return `on ${day(from)}`;
  const parts = [from === null ? '' : `from ${day(from)}`, to === null ? '' : `to ${day(to)}`].filter((p) => p !== '');
  return parts.length === 0 ? 'at any time' : parts.join(' ');
}
