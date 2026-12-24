import type { Tuple } from '../domain/relationships';

export interface CheckRequest extends Tuple {
  /** Relationships that hold for this check only (derived from the data, never stored). */
  readonly context?: readonly Tuple[];
}

/** Where relationships live and are evaluated (OpenFGA in production). */
export interface RelationshipStore {
  /** One answer per request, in order. */
  check(requests: readonly CheckRequest[]): Promise<boolean[]>;
  /** Objects of `type` that `user` has `relation` on. At most `limit` are returned. */
  listObjects(user: string, relation: string, type: string, limit: number): Promise<string[]>;
  /** Stored relationships on one object (not evaluated), for showing who something is shared with. */
  read(object: string): Promise<Tuple[]>;
  /** Idempotent: writing a tuple that exists or deleting one that does not is not an error. */
  write(writes: readonly Tuple[], deletes: readonly Tuple[]): Promise<void>;
}
