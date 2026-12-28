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
