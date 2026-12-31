import { recordTitle } from '../../../shared/metadata/record-title';
import type { FieldInfo } from '../../../shared/metadata/metadata';
import { useRead, useWorkspace } from '../../../shared/workspace/workspace';
import { documentTables } from './block-columns';
import { displayValue, type RecordJson } from '../../../shared/format/values';
import { useRelationTitles } from '../views/relation-titles';
import type { LayoutElement } from '@ew/shared/contracts';
import type { ReactElement } from 'react';
import { LinesTable } from './lines-block';

/** What a document comes to, under all of its tables. */
function DocumentTotals({ fields, record }: { fields: readonly string[]; record: RecordJson }): ReactElement | null {
  const { meta, settings } = useWorkspace();
  const shown = fields.map((k) => meta.field(record.object, k)).filter((f): f is FieldInfo => f !== undefined);
  if (shown.length === 0) return null;
  return (
    <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-2 self-end border-t-[1.5px] border-ink pt-3 text-right text-sm font-semibold">
      {shown.map((f) => (
        <div key={f.id} className="col-span-2 grid grid-cols-subgrid">
          <dt>{f.props.label}</dt>
          <dd className="ew-figures whitespace-nowrap">
            {displayValue(f.props, record.values[f.props.key], { timeZone: settings.timeZone }) || '—'}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The record as a printable page: who it is for, its dates, its lines and its totals. */
export function DocumentBlock({ element, record }: { element: LayoutElement; record: RecordJson }): ReactElement {
  const { meta, settings } = useWorkspace();
  const logo = useRead<{ logo: string | null }>('workspace.logo');
  const o = meta.object(record.object);
  const header = (element.fields ?? []).map((k) => meta.field(record.object, k)).filter((f): f is FieldInfo => f !== undefined);
  const titles = useRelationTitles(header, [record.values]);
  const tables = documentTables(meta, record.object, element);
  const several = tables.length > 1;
  const party = header.find((f) => f.props.type === 'relation');
  const rest = header.filter((f) => f !== party);
  const show = (f: FieldInfo): string =>
    displayValue(f.props, record.values[f.props.key], { timeZone: settings.timeZone, relationTitle: titles });
  return (
    <article
      aria-label={`${o?.props.labelSingular ?? 'Document'} ${recordTitle(meta, record)}`}
      className="flex w-full min-w-0 max-w-[720px] flex-col gap-5 rounded-md border border-rule bg-surface px-4 py-6 shadow-[0_12px_32px_rgb(21_29_42/0.08)] sm:px-9 sm:py-8"
    >
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-2.5">
          {logo.data?.logo != null ? (
            <img src={logo.data.logo} alt="" className="size-8 rounded-md object-contain" />
          ) : (
            <span aria-hidden className="grid size-8 place-items-center rounded-md bg-night text-sm font-bold text-night-accent">
              {(settings.name.trim()[0] ?? 'W').toUpperCase()}
            </span>
          )}
          <span className="font-semibold text-ink">{settings.name}</span>
        </div>
        <div className="text-right">
          <p className="text-2xl font-semibold tracking-tight text-ink">{o?.props.labelSingular}</p>
          <p className="ew-figures text-sm text-ink-muted">{recordTitle(meta, record)}</p>
        </div>
      </header>
      <dl className="flex flex-wrap gap-x-10 gap-y-3 text-sm">
        {party !== undefined ? (
          <div>
            <dt className="text-xs text-ink-muted">{party.props.label}</dt>
            <dd className="mt-0.5 font-semibold text-ink">{show(party) || '—'}</dd>
          </div>
        ) : null}
        {rest.map((f) => (
          <div key={f.id}>
            <dt className="text-xs text-ink-muted">{f.props.label}</dt>
            <dd className="ew-figures mt-0.5 font-semibold text-ink">{show(f) || '—'}</dd>
          </div>
        ))}
      </dl>
      {tables.map((t) => (
        <LinesTable
          key={t.object}
          object={t.object}
          via={t.via}
          record={record}
          columns={t.columns}
          totals={several ? undefined : element.totals}
          heading={several ? t.title : undefined}
          paper
        />
      ))}
      {several ? <DocumentTotals fields={element.totals ?? []} record={record} /> : null}
    </article>
  );
}
