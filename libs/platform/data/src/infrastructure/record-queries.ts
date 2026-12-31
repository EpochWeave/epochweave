import type { ObjectModel } from '../domain/object-model';
import type { Query } from '@ew/platform/tenancy';
import type { Actor } from '@ew/shared/contracts';
import type { FieldValue } from '../domain/values';

export type FilterOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'notContains' | 'in' | 'notIn' | 'isNull';

/** How a date or date-time key is grouped: its start of day, week (Monday), month, quarter or year, or its weekday (1 Monday to 7 Sunday) or hour (0 to 23). */
export type GroupBucket = 'day' | 'week' | 'month' | 'quarter' | 'year' | 'weekday' | 'hour';

/** A number or money total over records, as `aggregate` returns it. */
export type AggregateValue = number | string | { amount: string; currency: string } | null;

export interface RecordContext {
  readonly tenantId: string;
  readonly actor: Actor;
}

export interface RecordJson {
  readonly id: string;
  readonly object: string;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly createdBy: Actor;
  readonly updatedBy: Actor;
  readonly values: Record<string, FieldValue>;
}

export interface Condition {
  readonly field: string;
  readonly op: FilterOp;
  readonly value?: unknown;
}

/** Holds when it, or any of `or`, does. */
export interface RecordFilter extends Condition {
  readonly or?: readonly Condition[] | undefined;
}

export interface ListQuery {
  /** All of them must hold. */
  readonly filter?: readonly RecordFilter[];
  /** Words that must each appear in one of the record's text fields, or in the name of a record of `searchLinks` (any case). */
  readonly search?: string;
  /** Links whose records are searched by name too, with what the caller may read there. */
  readonly searchLinks?: readonly (SearchPlace & { readonly field: string })[];
  readonly sort?: readonly { field: string; direction: 'asc' | 'desc' }[];
  readonly limit?: number;
  /** Opaque cursor from a previous page. */
  readonly after?: string;
  /**
   * Limit to records the caller may read when they may not read them all: records owned by
   * `ownedBy` (created by that user, or by an agent for them) and the records in `ids`.
   */
  readonly restrict?: { readonly ownedBy?: string; readonly ids: readonly string[] };
}

/** Where to search, with what the caller may read there. */
export interface SearchPlace {
  readonly model: ObjectModel;
  readonly restrict?: ListQuery['restrict'];
}

/** A record that a search over several objects found. */
export interface SearchHit {
  readonly object: string;
  readonly id: string;
  readonly title: string;
  /** Where the words are, when they are not in its title. */
  readonly found?: { readonly label: string; readonly text: string };
}

export interface AggregateQuery {
  readonly measure: 'count' | 'sum';
  readonly field?: string;
  readonly filter: ListQuery['filter'];
  readonly exclude?: string;
}

/** Reads made inside a write's transaction, after its row locks (a transition re-checking its guard). */
export interface TxReader {
  aggregate(m: ObjectModel, a: AggregateQuery): Promise<AggregateValue>;
  groups(m: ObjectModel, q: GroupQuery): Promise<GroupRow[]>;
}

/**
 * Checks and numbers that must happen inside a write's own transaction (ADR 0021):
 * - parents: the record is part of these; each is read under a share lock and the write is refused
 *   when its `field` holds one of `blocked` (a locked state);
 * - verify: runs after the record's row lock, before the write, and throws to refuse it;
 * - sequences: fields given the next number of a gap-free counter;
 * - saved: runs once the record is written, with its id, for rows that belong to it (its files).
 */
export interface WriteGuards {
  readonly parents?: readonly {
    readonly model: ObjectModel;
    readonly id: string;
    readonly field: string;
    readonly blocked: readonly string[];
    readonly message: string;
  }[];
  readonly verify?: (tx: TxReader) => Promise<void>;
  readonly saved?: (q: Query, recordId: string) => Promise<void>;
  readonly sequences?: readonly {
    readonly field: string;
    /** Counter name: the field's component id. */
    readonly counter: string;
    /** The pattern rendered without its number: one counter per prefix. */
    readonly prefix: string;
    readonly render: (n: number) => string;
  }[];
}

/**
 * A field of the queried object, or of the record one of its relations points to ("entry.date":
 * through the relation `entry`, the field `date` of its target). One level deep.
 */
export interface FieldPath {
  readonly field: string;
  readonly via?: { readonly relation: string; readonly model: ObjectModel };
}

/** A grouping key: a field (or relation.field), optionally bucketed. */
export interface GroupKey extends FieldPath {
  readonly bucket?: GroupBucket;
}

/** One measure of a group: a count, or an aggregate of a field of the object, over the records that pass its filter. */
export interface GroupMeasure {
  readonly name: string;
  readonly op: 'count' | 'sum' | 'avg' | 'min' | 'max' | 'countDistinct';
  readonly field?: string;
  readonly filter?: readonly (FieldPath & { readonly op: FilterOp; readonly value?: unknown })[];
}

/**
 * Totals of an object's records, grouped (report queries). Filters may use fields of related records;
 * a related record the caller may not read takes its row out, so totals reveal nothing more than the
 * person could open.
 */
export interface GroupQuery {
  readonly groupBy: readonly GroupKey[];
  /** Sums of fields (a measure with op sum each). */
  readonly sums: readonly { readonly name: string; readonly field: string }[];
  /** Any other measures, after the sums. */
  readonly measures?: readonly GroupMeasure[];
  /** The time zone date-time buckets are taken in (the workspace's). Default UTC. */
  readonly timeZone?: string;
  readonly orderBy?: { readonly measure: string; readonly direction: 'asc' | 'desc' };
  /** Keep only the first rows (after ordering); more groups than this is not an error. */
  readonly top?: number;
  /** One with `or` compares fields of the object itself. */
  readonly filter: readonly (FieldPath & RecordFilter)[];
  readonly restrict?: ListQuery['restrict'];
  readonly relatedRestrict?: Readonly<Record<string, NonNullable<ListQuery['restrict']>>>;
  readonly limit?: number;
  /** Leave out one record (the one a rule checks). */
  readonly exclude?: string;
  /**
   * Money in the base currency (ADR 0026): converted fields add up their base amounts, other money
   * is converted at the rate of `date` (or the day the record was created). A missing rate stops
   * the query with the pair and the day.
   */
  readonly inBase?: { readonly currency: string; readonly date?: FieldPath };
}

export interface GroupRow {
  readonly keys: readonly unknown[];
  /** Exact values of the sums and measures as decimal text (null over nothing), with the currency of money ones. */
  readonly sums: Readonly<Record<string, string | null>>;
  readonly currencies: Readonly<Record<string, string | null>>;
  readonly count: number;
}

/** A move along a status flow that was decided on. */
export interface StatusChange {
  readonly field: string;
  readonly event: string;
  readonly from: string;
  readonly to: string;
}

/** One record's part of a save of many, by the version the caller read. */
export interface RecordSave {
  readonly id: string;
  readonly version: number;
  readonly values?: Record<string, unknown>;
  readonly move?: StatusChange;
  readonly guards?: WriteGuards | undefined;
}

/** A deleted record, with when it was deleted and by whom. */
export interface DeletedRecord {
  readonly record: RecordJson;
  readonly deletedAt: string;
  readonly deletedBy: Actor;
}
