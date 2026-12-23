import { Button, type Column, EmptyState, LedgerTable, SimpleDialog, useToast } from '@ew/ui/components';
import { useInfiniteQuery, useQueries } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { describeError } from '../api/client';
import { useSession } from '../app/session';
import { ErrorNote, PageHeader } from '../app/ui';
import { useWorkspace, useWrite } from '../app/workspace';
import type { FieldInfo, WorkspaceMeta } from '../domain/metadata';
import { asText, displayValue, type RecordJson } from '../domain/values';
import { RecordFields, useRecordForm } from './record-form';

interface Page {
  readonly records: RecordJson[];
  readonly next?: string;
}

/** Titles of records that relation fields point at, so lists show names rather than ids. */
export function useRelationTitles(fields: readonly FieldInfo[]): (id: string) => string | undefined {
  const { id: ws, meta } = useWorkspace();
  const { api } = useSession();
  const targets = [
    ...new Set(fields.filter((f) => f.props.type === 'relation' && f.props.target !== undefined).map((f) => f.props.target ?? '')),
  ];
  const results = useQueries({
    queries: targets.map((t) => ({
      queryKey: [ws, 'records.list', { object: t, limit: 500 }],
      queryFn: () => api.command<Page>(ws, 'records.list', { object: t, limit: 500 }),
    })),
  });
  const titles = new Map<string, string>();
  results.forEach((r, i) => {
    const title = meta.titleField(targets[i] ?? '');
    for (const rec of r.data?.records ?? []) titles.set(rec.id, title ? asText(rec.values[title.props.key]) : rec.id);
  });
  return (id: string) => titles.get(id);
}

export function recordTitle(meta: WorkspaceMeta, r: RecordJson): string {
  const t = meta.titleField(r.object);
  const v = t ? r.values[t.props.key] : undefined;
  return asText(v) || 'Untitled';
}

export function RecordList(): ReactElement {
  const { object = '' } = useParams();
  const { id: ws, meta, access, settings } = useWorkspace();
  const { api } = useSession();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const o = meta.object(object);
  const view = meta.views(object, 'table')[0];
  const [sort, setSort] = useState<{ key: string; direction: 'asc' | 'desc' } | undefined>(() => {
    const s = view?.props.sort?.[0];
    return s ? { key: s.field, direction: s.direction } : undefined;
  });
  const columnsMeta = meta.listColumns(object, view);
  const titles = useRelationTitles(columnsMeta);
  const input = {
    object,
    ...(sort ? { sort: [{ field: sort.key, direction: sort.direction }] } : {}),
    ...(view?.props.filter ? { filter: view.props.filter } : {}),
    limit: 50,
  };
  const list = useInfiniteQuery({
    queryKey: [ws, 'records.list', input],
    queryFn: ({ pageParam }) =>
      api.command<Page>(ws, 'records.list', { ...input, ...(pageParam !== undefined ? { after: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next,
    enabled: o !== undefined,
  });
  if (!o)
    return (
      <div className="p-6">
        <ErrorNote error={new Error(`This workspace has no object "${object}".`)} />
      </div>
    );
  const rows = list.data?.pages.flatMap((p) => p.records) ?? [];
  const ctx = { timeZone: settings.timeZone, relationTitle: titles };
  const numeric = new Set(['integer', 'decimal', 'money']);
  const columns: Column<RecordJson>[] = columnsMeta.map((f, i) => ({
    key: f.props.key,
    label: f.props.label,
    sortable: f.props.type !== 'json' && f.props.type !== 'multiSelect',
    ...(numeric.has(f.props.type) ? { align: 'end' as const } : {}),
    render: (r) =>
      i === 0 ? displayValue(f.props, r.values[f.props.key], ctx) || 'Untitled' : displayValue(f.props, r.values[f.props.key], ctx),
  }));
  const canCreate = access.canCreate.includes(object);
  const creating = params.get('new') === '1';
  const setCreating = (v: boolean): void => {
    const next = new URLSearchParams(params);
    if (v) next.set('new', '1');
    else next.delete('new');
    setParams(next, { replace: true });
  };
  return (
    <>
      <PageHeader
        title={o.props.labelPlural}
        description={o.props.description}
        actions={
          canCreate ? (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              <Plus aria-hidden />
              New {o.props.labelSingular.toLowerCase()}
            </Button>
          ) : undefined
        }
      />
      <div className="px-6 py-4">
        {list.error ? <ErrorNote error={list.error} /> : null}
        {columns.length === 0 ? (
          <EmptyState title={`${o.props.labelPlural} have no fields yet`}>
            Add fields in the builder to choose what each record holds.
          </EmptyState>
        ) : (
          <LedgerTable
            caption={o.props.labelPlural}
            columns={columns}
            rows={rows}
            rowKey={(r) => r.id}
            sort={sort}
            onSortChange={setSort}
            onOpen={(r) => void navigate(`/w/${ws}/o/${object}/${r.id}`)}
            loading={list.isLoading || list.isFetchingNextPage}
            empty={
              <EmptyState
                title={`No ${o.props.labelPlural.toLowerCase()} yet`}
                action={
                  canCreate ? (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setCreating(true);
                      }}
                    >
                      New {o.props.labelSingular.toLowerCase()}
                    </Button>
                  ) : undefined
                }
              >
                {canCreate ? `Records you add appear here.` : `There is nothing here you can see.`}
              </EmptyState>
            }
          />
        )}
        {list.hasNextPage ? (
          <Button variant="outline" className="mt-3" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}>
            Show more
          </Button>
        ) : null}
      </div>
      {canCreate ? <CreateRecord key={String(creating)} object={object} open={creating} onOpenChange={setCreating} /> : null}
    </>
  );
}

function CreateRecord({ object, open, onOpenChange }: { object: string; open: boolean; onOpenChange: (v: boolean) => void }): ReactElement {
  const { id: ws, meta } = useWorkspace();
  const o = meta.object(object);
  const fields = meta.formFields(object);
  const form = useRecordForm(fields);
  const create = useWrite<{ object: string; values: Record<string, unknown>; id: string }, RecordJson>('records.create');
  const toast = useToast();
  const navigate = useNavigate();
  // An id chosen here makes a retried save safe: the same id never creates twice.
  const [id] = useState(() => crypto.randomUUID());
  const label = o?.props.labelSingular ?? 'record';
  const save = (): void => {
    const values = form.collect();
    if (!values) return;
    create.mutate(
      { object, values, id },
      {
        onSuccess: (r) => {
          toast({ tone: 'settled', message: `${label} created` });
          onOpenChange(false);
          void navigate(`/w/${ws}/o/${object}/${r.id}`);
        },
      },
    );
  };
  return (
    <SimpleDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`New ${label.toLowerCase()}`}
      actions={
        <>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Cancel
          </Button>
          <Button onClick={save} disabled={create.isPending}>
            {create.isPending ? 'Creating' : `Create ${label.toLowerCase()}`}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        className="flex flex-col gap-4"
      >
        <RecordFields fields={fields} form={form} />
        {create.error ? (
          <p role="alert" className="text-refused">
            {describeError(create.error)}
          </p>
        ) : null}
        <button type="submit" hidden />
      </form>
    </SimpleDialog>
  );
}
