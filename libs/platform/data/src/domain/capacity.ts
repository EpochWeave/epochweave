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
  readonly resource: { readonly via: string; readonly model: ObjectModel; readonly limit?: string };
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
    resource: { via: c.resource, model: resource, ...(c.limit !== undefined ? { limit: c.limit } : {}) },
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

/** The capacities a saved record may take more of: its own, and those of the records that are part of it. */
export function capacitiesTouching(
  models: Models,
  m: ObjectModel,
): { readonly side: 'holder' | 'parent'; readonly capacity: CapacityModel }[] {
  return [...models.values()].flatMap((holder): { side: 'holder' | 'parent'; capacity: CapacityModel }[] => {
    const capacity = holder.object.capacity ? capacityOf(models, holder) : undefined;
    if (!capacity) return [];
    if (holder.object.key === m.object.key) return [{ side: 'holder', capacity }];
    return capacity.parent?.model.object.key === m.object.key ? [{ side: 'parent', capacity }] : [];
  });
}

/** A record in memory, for looking at capacity without a database. */
export interface HeldRecord {
  readonly id: string;
  readonly values: Values;
}

/** What `claimants` take too much of among records in memory: the same count as the database makes. */
export function shortageAmong(
  c: CapacityModel,
  recordsOf: (object: string) => readonly HeldRecord[],
  claimants: { readonly side: 'holder' | 'parent'; readonly id: string },
  now: Date,
): { readonly period: Period; readonly short: readonly Shortage[] } | undefined {
  const parents = new Map(c.parent ? recordsOf(c.parent.model.object.key).map((r) => [r.id, r]) : []);
  const at = (v: unknown, open: number): number => (typeof v === 'string' ? Date.parse(v) : open);
  const claims = recordsOf(c.holder.object.key).flatMap((h) => {
    const parent = c.parent && parents.get(String(h.values[c.parent.via]));
    const resource = h.values[c.resource.via];
    if (typeof resource !== 'string' || (c.parent && !parent)) return [];
    const read = (f: TakenField): unknown => (f.linked ? parent : h)?.values[f.key];
    const status = c.status && String(read(c.status.field));
    if (c.status && status !== undefined && !c.status.counts.includes(status)) return [];
    const end = at(read(c.to), Infinity);
    const today = c.timed ? now.getTime() : Date.parse(now.toISOString().slice(0, 10));
    return [
      {
        resource,
        mine: (claimants.side === 'holder' ? h.id : parent?.id) === claimants.id,
        quantity: c.quantity === undefined ? 1 : Number(h.values[c.quantity] ?? 0),
        starts: at(read(c.from), -Infinity),
        ends: status !== undefined && c.status?.open.includes(status) === true ? Math.max(end, today) : end,
      },
    ];
  });
  const mine = claims.filter((x) => x.mine);
  if (mine.length === 0) return undefined;
  const from = Math.min(...mine.map((x) => x.starts));
  const to = Math.max(...mine.map((x) => x.ends));
  const lasts = (ends: number, moment: number): boolean => (c.timed ? ends > moment : ends >= moment);
  const busiest = (of: typeof claims): number => {
    const meeting = of.filter((x) => lasts(x.ends, from) && lasts(to, x.starts)).map((x) => ({ ...x, starts: Math.max(x.starts, from) }));
    const together = (moment: number): number =>
      meeting.filter((x) => x.starts <= moment && lasts(x.ends, moment)).reduce((n, x) => n + x.quantity, 0);
    return Math.max(0, ...meeting.map((x) => together(x.starts)));
  };
  const short = [...new Set(mine.map((x) => x.resource))].flatMap((resource): Shortage[] => {
    const record = recordsOf(c.resource.model.object.key).find((r) => r.id === resource);
    const limit = c.resource.limit === undefined ? 1 : Number(record?.values[c.resource.limit] ?? 0);
    const taken = busiest(claims.filter((x) => x.resource === resource));
    const wanted = busiest(mine.filter((x) => x.resource === resource));
    const title = record?.values[c.resource.model.object.titleField ?? ''];
    return taken > limit
      ? [{ resource, title: typeof title === 'string' ? title : '', limit, wanted, free: limit - (taken - wanted) }]
      : [];
  });
  const said = (moment: number): string | null =>
    Number.isFinite(moment) ? new Date(moment).toISOString().slice(0, c.timed ? undefined : 10) : null;
  return short.length > 0 ? { period: { from: said(from), to: said(to) }, short } : undefined;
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
