import type { FieldProps } from '@ew/shared/contracts';
import { filesOf } from '../../../shared/format/files';
import { asText, type RecordJson } from '../../../shared/format/values';
import { workbook, type XlsxCell } from '../../../shared/format/xlsx';
import type { FieldInfo } from '../../../shared/metadata/metadata';
import { saveFile } from '../../../shared/ui/save-file';

const PAGE = 500;

/** A value as a cell that Import reads back as the same value. */
function cellOf(f: FieldProps, v: unknown, title: (id: string) => string | undefined): XlsxCell {
  if (v === null || v === undefined || v === '') return null;
  const label = (id: unknown): string => f.options?.find((o) => o.id === id)?.label ?? asText(id);
  switch (f.type) {
    case 'integer':
    case 'decimal':
      return Number(v);
    case 'money': {
      const m = v as { amount: string; currency: string };
      return f.currency !== undefined ? { value: Number(m.amount), format: 'money' } : `${m.currency} ${m.amount}`;
    }
    case 'boolean':
      return v === true ? 'Yes' : 'No';
    case 'select':
    case 'status':
      return label(v);
    case 'multiSelect':
      return Array.isArray(v) ? v.map(label).join(', ') : asText(v);
    case 'relation':
    case 'person':
      return title(asText(v)) ?? '';
    case 'file':
    case 'image':
      return filesOf(v)
        .map((x) => x.name)
        .join(', ');
    default:
      return asText(v);
  }
}

/** Every record a list holds, as an Excel file with the list's columns. It can be changed and imported again. */
export async function downloadList(o: {
  readonly command: <T>(name: string, input: unknown) => Promise<T>;
  readonly name: string;
  readonly fields: readonly FieldInfo[];
  /** What the list asks for: its object, filters, search and order. */
  readonly query: Readonly<Record<string, unknown>>;
}): Promise<number> {
  const records: RecordJson[] = [];
  let after: string | undefined;
  do {
    const page: { records: RecordJson[]; next?: string } = await o.command('records.list', {
      ...o.query,
      limit: PAGE,
      ...(after !== undefined ? { after } : {}),
    });
    records.push(...page.records);
    after = page.next;
  } while (after !== undefined);
  const titles = new Map<string, string>();
  if (o.fields.some((f) => f.props.type === 'person'))
    for (const m of await o.command<{ user: { id: string; displayName: string } }[]>('members.list', {}))
      titles.set(m.user.id, m.user.displayName);
  for (const f of o.fields) {
    if (f.props.type !== 'relation' || f.props.target === undefined) continue;
    const ids = [...new Set(records.map((r) => r.values[f.props.key]).filter((v): v is string => typeof v === 'string'))];
    for (let at = 0; at < ids.length; at += PAGE) {
      const found = await o.command<{ titles: Record<string, string> }>('records.titles', {
        object: f.props.target,
        ids: ids.slice(at, at + PAGE),
      });
      for (const [id, title] of Object.entries(found.titles)) titles.set(id, title);
    }
  }
  const rows = records.map((r) => o.fields.map((f) => cellOf(f.props, r.values[f.props.key], (id) => titles.get(id))));
  const bytes = workbook([{ name: o.name, rows: [o.fields.map((f) => f.props.label), ...rows] }]);
  saveFile(
    new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `${o.name.replace(/[^\p{L}\p{N} ._-]/gu, '')}.xlsx`,
  );
  return records.length;
}
