import type { ReactElement } from 'react';
import { useWorkspace } from '../../../shared/workspace/workspace';
import type { FieldInfo } from '../../../shared/metadata/metadata';
import type { FileLinks } from '../../../shared/format/files';
import { displayValue, type RecordJson } from '../../../shared/format/values';
import { CellValue } from './cell-value';

/** Smaller values at the foot of a card; the record's page has the rest. */
const SHOWN = 3;
const isLink = (f: FieldInfo): boolean => f.props.type === 'relation';

/** Records on a phone, a card each: its name and amount, who it is about and its stage, then a few smaller values. */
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
  // The stage always shows, also when the view leaves its column out.
  const object = groups[0]?.rows[0]?.r.object ?? '';
  const status = meta.fields(object).find((f) => f.props.type === 'status');
  // The total comes after the amounts it is made of.
  const amount = others.findLast((f) => f.props.type === 'money');
  const textOf = (f: FieldInfo, r: RecordJson): string =>
    displayValue(f.props, r.values[f.props.key], { timeZone: settings.timeZone, relationTitle });
  return (
    <div className="flex flex-col">
      {groups.map((g) => (
        <section key={g.key} aria-label={g.label !== '' ? g.label : label}>
          {g.label !== '' ? <h2 className="bg-head-band px-6 py-2 text-xs font-medium text-ink-muted">{g.label}</h2> : null}
          <ul>
            {g.rows.map(({ r }) => {
              const filled = others.filter((f) => f.id !== status?.id && f !== amount && textOf(f, r) !== '');
              const [about, ...rest] = filled.sort((a, b) => Number(isLink(b)) - Number(isLink(a)));
              const name = (title ? textOf(title, r) : '') || 'Untitled';
              return (
                <li key={r.id} className="relative flex flex-col gap-1 border-b border-hairline px-6 py-3.5 active:bg-sunken">
                  <div className="flex items-baseline justify-between gap-4">
                    <button
                      type="button"
                      // The whole card opens the record.
                      className="min-w-0 text-left text-[15px] font-semibold text-ink [overflow-wrap:anywhere] after:absolute after:inset-0"
                      onClick={() => {
                        onOpen(r.id);
                      }}
                    >
                      {name}
                    </button>
                    {amount && textOf(amount, r) !== '' ? (
                      <span className="flex max-w-[60%] flex-wrap items-baseline justify-end gap-x-1.5">
                        <span className="text-[13px] text-ink-muted">{amount.props.label}</span>
                        <span className="ew-figures text-[15px] font-semibold text-ink">{textOf(amount, r)}</span>
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center justify-between gap-4 text-sm">
                    <span className="min-w-0 truncate text-ink">
                      {about ? (
                        <CellValue meta={meta} field={about} value={r.values[about.props.key]} text={textOf(about, r)} links={links} />
                      ) : null}
                    </span>
                    {status ? (
                      <span className="shrink-0">
                        <CellValue meta={meta} field={status} value={r.values[status.props.key]} text={textOf(status, r)} links={links} />
                      </span>
                    ) : null}
                  </div>
                  {rest.length > 0 ? (
                    <dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-[13px]">
                      {rest.slice(0, SHOWN).map((f) => (
                        <div key={f.id} className="flex min-w-0 items-baseline gap-1.5">
                          <dt className="shrink-0 text-ink-muted">{f.props.label}</dt>
                          <dd className="min-w-0 truncate text-ink">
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
