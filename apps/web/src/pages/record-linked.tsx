import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { useRead, useWorkspace } from '../app/workspace';
import type { FieldInfo } from '../domain/metadata';
import { displayValue, type RecordJson } from '../domain/values';
import { recordTitle, useRelationTitles } from './records';

/** Fields of other objects that link to records of this one ("Leases" link to a "Tenant"). */
export function linkingFields(meta: ReturnType<typeof useWorkspace>['meta'], object: string): FieldInfo[] {
  return meta
    .objects()
    .flatMap((o) => meta.fields(o.props.key))
    .filter((f) => f.props.type === 'relation' && f.props.target === object);
}

/** Every record that links to this one, grouped by the field that links. */
export function LinkedRecords({ record }: { record: RecordJson }): ReactElement {
  const { meta } = useWorkspace();
  const linking = linkingFields(meta, record.object);
  if (linking.length === 0) return <p className="text-sm text-ink-muted">Nothing links to this record.</p>;
  return (
    <div className="flex flex-col gap-6">
      {linking.map((f) => (
        <LinkedGroup key={f.id} field={f} record={record} />
      ))}
    </div>
  );
}

function LinkedGroup({ field, record }: { field: FieldInfo; record: RecordJson }): ReactElement {
  const { id: ws, meta, settings } = useWorkspace();
  const object = field.props.object;
  const o = meta.object(object);
  const list = useRead<{ records: RecordJson[] }>('records.list', {
    object,
    filter: [{ field: field.props.key, op: 'eq', value: record.id }],
    limit: 50,
  });
  const title = meta.titleField(object);
  const extra = meta
    .fields(object)
    .filter((f) => f.id !== title?.id && f.id !== field.id && f.props.type !== 'longText' && f.props.type !== 'json')
    .slice(0, 3);
  const titles = useRelationTitles(
    extra,
    (list.data?.records ?? []).map((r) => r.values),
  );
  const ctx = { timeZone: settings.timeZone, relationTitle: titles };
  const rows = list.data?.records ?? [];
  return (
    <section aria-label={`${o?.props.labelPlural ?? object} by ${field.props.label}`} className="flex flex-col gap-2">
      <h3 className="flex items-baseline gap-2 text-sm font-medium text-ink">
        {o?.props.labelPlural}
        <span className="text-ink-faint">{list.data ? rows.length : ''}</span>
        <span className="font-normal text-ink-muted">as {field.props.label.toLowerCase()}</span>
      </h3>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-rule px-3 py-3 text-sm text-ink-muted">
          {list.isLoading ? 'Loading' : 'None yet.'}
        </p>
      ) : (
        <ul className="divide-y divide-rule overflow-hidden rounded-lg border border-rule bg-surface">
          {rows.map((r) => (
            <li key={r.id}>
              <Link
                to={`/w/${ws}/o/${object}/${r.id}`}
                className="grid grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))] items-center gap-3 px-3 py-2.5 text-sm hover:bg-sunken/60"
              >
                <span className="truncate font-medium text-ink">{recordTitle(meta, r)}</span>
                {extra.map((f) => (
                  <span key={f.id} className="truncate text-ink-muted">
                    {displayValue(f.props, r.values[f.props.key], ctx)}
                  </span>
                ))}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
