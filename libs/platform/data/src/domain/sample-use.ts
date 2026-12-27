/** A sample record and the records it links to. */
export interface SampleRow {
  readonly id: string;
  readonly object: string;
  readonly title: string;
  readonly links: readonly { readonly id: string; readonly object: string; readonly parent: boolean }[];
}

/** Items by key, each as `value` gives it, in the order they came. */
export function grouped<T, V>(items: Iterable<T>, key: (item: T) => string, value: (item: T) => V): Map<string, V[]> {
  const out = new Map<string, V[]>();
  for (const item of items) {
    const v = value(item);
    const list = out.get(key(item));
    if (list) list.push(v);
    else out.set(key(item), [v]);
  }
  return out;
}

/**
 * The records to keep when some are in use: those, every sample record they link to, and the parts
 * of each (its lines), so a kept record is as complete as it was.
 */
export function closure(rows: ReadonlyMap<string, SampleRow>, used: ReadonlySet<string>): SampleRow[] {
  const parts = grouped(
    [...rows.values()].flatMap((r) => r.links.filter((l) => l.parent).map((l) => ({ whole: l.id, part: r.id }))),
    (x) => x.whole,
    (x) => x.part,
  );
  const kept = new Map<string, SampleRow>();
  const queue = [...used];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    const row = rows.get(id);
    if (!row || kept.has(id)) continue;
    kept.set(id, row);
    queue.push(...row.links.map((l) => l.id), ...(parts.get(id) ?? []));
  }
  return [...kept.values()];
}
