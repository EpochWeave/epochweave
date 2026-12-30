import { EmptyState, Skeleton } from '@ew/ui/components';
import { ME } from '@ew/shared/contracts';
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { displayValue, type RecordJson } from '../../shared/format/values';
import type { FieldInfo, WorkspaceMeta } from '../../shared/metadata/metadata';
import { ErrorNote, PageHeader } from '../../shared/ui/page';
import { useRead, useReads, useWorkspace } from '../../shared/workspace/workspace';
import { CellValue } from './views/cell-value';
import { NOT_VISIBLE, useRelationTitles } from './views/relation-titles';
import type { ApiFilter } from './views/view-model';

/** Records of one kind shown before the list takes over. */
const SHOWN = 25;

interface Pile {
  readonly field: FieldInfo;
  readonly input: { readonly object: string; readonly filter: readonly ApiFilter[] };
}

/** The records that are someone's to work on: one pile for each field that assigns them, without what is finished. */
function piles(meta: WorkspaceMeta): Pile[] {
  return meta.objects().flatMap((o) => {
    const object = o.props.key;
    const finished = meta.flows(object).flatMap((f): ApiFilter[] => {
      const last = Object.entries(f.props.states)
        .filter(([, s]) => s.type === 'final')
        .map(([key]) => key);
      return last.length > 0 ? [{ field: f.props.field, op: 'notIn', value: last }] : [];
    });
    return meta
      .fields(object)
      .filter((f) => f.props.type === 'person' && f.props.assigns === true)
      .map((field) => ({ field, input: { object, filter: [{ field: field.props.key, op: 'eq' as const, value: ME }, ...finished] } }));
  });
}

/** Whether anything here can be someone's, and how much is yours now. */
export function useMyWork(): { readonly any: boolean; readonly count: number } {
  const { meta } = useWorkspace();
  const all = piles(meta);
  const counts = useReads<{ total: number }>(
    'records.count',
    all.map((p) => p.input),
  );
  return { any: all.length > 0, count: counts.reduce((n, c) => n + c.total, 0) };
}

/** Everything assigned to you that is not finished, whatever kind of record it is. */
export function MyWork(): ReactElement {
  const { meta } = useWorkspace();
  const all = piles(meta);
  const { count } = useMyWork();
  return (
    <>
      <PageHeader title="My work" description="What is assigned to you and not finished yet." />
      <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto px-6 pb-8 pt-2">
        {all.map((p) => (
          <PileOf key={p.field.id} pile={p} />
        ))}
        {count === 0 ? (
          <EmptyState title="Nothing is waiting for you">Records show here when someone assigns them to you.</EmptyState>
        ) : null}
      </div>
    </>
  );
}

function PileOf({ pile }: { pile: Pile }): ReactElement | null {
  const { id: ws, meta, settings } = useWorkspace();
  const { object } = pile.input;
  const o = meta.object(object)?.props;
  const own = meta.fields(object);
  const when = own.find((f) => f.props.type === 'date' || f.props.type === 'datetime');
  const title = meta.titleField(object);
  const stage = own.find((f) => f.props.type === 'status');
  const about = meta
    .listColumns(object)
    .filter((f) => ![title, when, stage, pile.field].some((x) => x?.id === f.id))
    .slice(0, 2);
  const list = useRead<{ records: RecordJson[]; next?: string }>('records.list', {
    ...pile.input,
    ...(when ? { sort: [{ field: when.props.key, direction: 'asc' }] } : {}),
    limit: SHOWN,
  });
  const records = list.data?.records ?? [];
  const relationTitle = useRelationTitles(
    [title, ...about].filter((f) => f !== undefined),
    records.map((r) => r.values),
  );
  const ctx = { timeZone: settings.timeZone, relationTitle };
  const text = (f: FieldInfo, r: RecordJson): string => displayValue(f.props, r.values[f.props.key], ctx);
  // Two fields can assign the same kind of record: then each says which it is.
  const several = own.filter((f) => f.props.type === 'person' && f.props.assigns === true).length > 1;
  if (list.error) return <ErrorNote error={list.error} />;
  if (list.isLoading) return <Skeleton className="h-24 shrink-0 rounded-sheet" />;
  if (records.length === 0) return null;
  return (
    <section aria-label={o?.labelPlural} className="max-w-4xl">
      <h2 className="pb-2 text-sm font-semibold">
        {o?.labelPlural}
        {several ? <span className="font-normal text-ink-muted"> as {pile.field.props.label.toLowerCase()}</span> : null}
      </h2>
      <ul className="divide-y divide-hairline overflow-hidden rounded-sheet border border-hairline bg-card">
        {records.map((r) => (
          <li key={r.id}>
            <Link
              to={`/w/${ws}/o/${object}/${r.id}`}
              className="flex min-h-12 items-center gap-4 px-4 py-2 hover:bg-sunken max-sm:flex-wrap max-sm:gap-y-0.5"
            >
              <span className="min-w-0 flex-1 basis-40">
                <span className="block truncate font-medium">{(title ? text(title, r) : '') || 'Untitled'}</span>
                <span className="block truncate text-sm text-ink-muted">
                  {about
                    .map((f) => text(f, r))
                    .filter((v) => v !== '' && v !== NOT_VISIBLE)
                    .join(', ')}
                </span>
              </span>
              {when ? <span className="w-36 shrink-0 text-sm tabular-nums text-ink-muted max-sm:w-auto">{text(when, r)}</span> : null}
              {stage ? (
                <span className="w-28 shrink-0 text-sm max-sm:w-auto">
                  <CellValue meta={meta} field={stage} value={r.values[stage.props.key]} text={text(stage, r)} links={{}} />
                </span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
      {list.data?.next !== undefined ? (
        <Link to={`/w/${ws}/o/${object}`} className="mt-2 inline-block text-sm text-ink-muted underline underline-offset-4 hover:text-ink">
          See all in {o?.labelPlural}
        </Link>
      ) : null}
    </section>
  );
}
