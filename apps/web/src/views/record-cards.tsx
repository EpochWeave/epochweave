import type { ReactElement } from 'react';
import { useWorkspace } from '../app/workspace';
import type { FieldInfo } from '../domain/metadata';
import type { FileLinks } from '../domain/files';
import { displayValue, type RecordJson } from '../domain/values';
import { CellValue } from './cell-value';

/** Values on a card under its title; the record's page has the rest. */
const SHOWN = 4;

/** Records on a phone: a card each, with the view's first column as its title, its stage, and the next few that hold something. */
export function RecordCards({
  label,
  groups,
  fields,
  links,
  relationTitle,
  onOpen,
}: {
  label: string | undefined;
  groups: readonly { readonly key: string; readonly label: string; readonly rows: readonly { readonly r: RecordJson }[] }[];
  /** The view's columns, in their order. */
  fields: readonly FieldInfo[];
  links: Readonly<Record<string, FileLinks>>;
  relationTitle: (id: string) => string | undefined;
  onOpen: (id: string) => void;
}): ReactElement {
  const { meta, settings } = useWorkspace();
  const [title, ...others] = fields;
  const status = others.find((f) => f.props.type === 'status');
  const textOf = (f: FieldInfo, r: RecordJson): string =>
    displayValue(f.props, r.values[f.props.key], { timeZone: settings.timeZone, relationTitle });
  return (
    <div className="flex flex-col">
      {groups.map((g) => (
        <section key={g.key} aria-label={g.label !== '' ? g.label : label}>
          {g.label !== '' ? <h2 className="bg-head-band px-6 py-2 text-xs font-medium text-ink-muted">{g.label}</h2> : null}
          <ul>
            {g.rows.map(({ r }) => {
              const values = others.filter((f) => f !== status && textOf(f, r) !== '').slice(0, SHOWN);
              const name = (title ? textOf(title, r) : '') || 'Untitled';
              return (
                <li key={r.id} className="relative border-b border-hairline px-6 py-3 active:bg-sunken">
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      // The whole card opens the record.
                      className="min-w-0 text-left font-semibold text-ink [overflow-wrap:anywhere] after:absolute after:inset-0"
                      onClick={() => {
                        onOpen(r.id);
                      }}
                    >
                      {name}
                    </button>
                    {status ? (
                      <span className="shrink-0">
                        <CellValue meta={meta} field={status} value={r.values[status.props.key]} text={textOf(status, r)} links={links} />
                      </span>
                    ) : null}
                  </div>
                  {values.length > 0 ? (
                    <dl className="mt-1 flex flex-col gap-0.5 text-sm">
                      {values.map((f) => (
                        <div key={f.id} className="flex items-baseline justify-between gap-4">
                          <dt className="shrink-0 text-ink-muted">{f.props.label}</dt>
                          <dd className="min-w-0 truncate text-right text-ink">
                            <CellValue meta={meta} field={f} value={r.values[f.props.key]} text={textOf(f, r)} links={links} />
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
