import { samplePropsSchema } from '@ew/shared/contracts';
import type { WorkspaceMeta } from '../metadata/metadata';

/** Sample data as `sampleData.status` and `sampleData.preview` return it (ADR 0045). */
export interface SampleStatus {
  readonly defined: readonly { readonly id: string; readonly name: string; readonly description?: string; readonly records: number }[];
  readonly loaded: readonly { readonly object: string; readonly label: string; readonly records: number }[];
  readonly running: 'load' | 'reset' | 'remove' | null;
  readonly error: string | null;
}

interface NamedRecord {
  readonly object: string;
  readonly id: string;
  readonly title: string;
}

export interface SamplePreview {
  readonly records: number;
  readonly changed: number;
  readonly used: readonly { readonly sample: NamedRecord; readonly by: NamedRecord }[];
  readonly usedTotal: number;
  readonly kept: number;
}

export const totalRecords = (items: readonly { readonly records: number }[]): number => items.reduce((n, x) => n + x.records, 0);

/** "1 record", "12 records". */
export const countOf = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** What a set of sample data makes: how many records of each kind, in the order they first come. */
export function sampleKinds(
  meta: WorkspaceMeta,
  id: string,
): { readonly object: string; readonly label: string; readonly icon: string | undefined; readonly records: number }[] {
  const sample = samplePropsSchema.safeParse(meta.component(id)?.props);
  if (!sample.success) return [];
  const counts = new Map<string, number>();
  for (const { object } of sample.data.elements) if (object !== undefined) counts.set(object, (counts.get(object) ?? 0) + 1);
  return [...counts].map(([object, records]) => {
    const props = meta.object(object)?.props;
    return { object, records, label: (records === 1 ? props?.labelSingular : props?.labelPlural) ?? object, icon: props?.icon };
  });
}
