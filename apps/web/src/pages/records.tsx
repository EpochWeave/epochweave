import { Button, SimpleDialog, useToast } from '@ew/ui/components';
import { useInfiniteQuery, useQueries } from '@tanstack/react-query';
import { Maximize2, Plus, Table2, X } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { describeError } from '../api/client';
import { useSession } from '../app/session';
import { ErrorNote, PageHeader } from '../app/ui';
import { useRead, useWorkspace, useWrite } from '../app/workspace';
import type { FieldInfo, WorkspaceMeta } from '../domain/metadata';
import { asText, type RecordJson } from '../domain/values';
import { DataGrid } from '../views/data-grid';
import { Kanban } from '../views/kanban';
import { useViews } from '../views/use-views';
import { ViewBar } from '../views/view-bar';
import { prefillFromFilters, toApiFilter } from '../views/view-model';
import { RecordFields, useRecordForm } from './record-form';
import { RecordBody } from './record';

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
  const { meta } = useWorkspace();
  const o = meta.object(object);
  if (!o)
    return (
      <div className="p-6">
        <ErrorNote error={new Error(`This workspace has no object "${object}".`)} />
      </div>
    );
  // A new object starts fresh: its views, filters and selection never carry over.
  return <ObjectRecords key={object} object={object} />;
}

function ObjectRecords({ object }: { object: string }): ReactElement {
  const { id: ws, meta, access } = useWorkspace();
  const { api } = useSession();
  const [params, setParams] = useSearchParams();
  const views = useViews(object);
  const [search, setSearch] = useState('');
  const [prefill, setPrefill] = useState<Record<string, unknown>>();
  const peek = params.get('peek') ?? undefined;
  const setPeek = (id: string | undefined): void => {
    const next = new URLSearchParams(params);
    if (id === undefined) next.delete('peek');
    else next.set('peek', id);
    setParams(next, { replace: true });
  };
  const o = meta.object(object);
  const s = views.state;
  const typeOf = (k: string) => meta.field(object, k)?.props.type;
  const filters = toApiFilter(s.filters, typeOf);
  const shown = s.columns
    .filter((c) => c.hidden !== true)
    .map((c) => meta.field(object, c.field))
    .filter((f): f is FieldInfo => f !== undefined);
  const titles = useRelationTitles(shown);
  const input = {
    object,
    ...(filters.length > 0 ? { filter: filters } : {}),
    ...(s.sorts.length > 0 ? { sort: s.sorts.map((x) => ({ field: x.field, direction: x.direction })) } : {}),
    ...(search.trim() !== '' ? { search: search.trim() } : {}),
    limit: 100,
  };
  const list = useInfiniteQuery({
    queryKey: [ws, 'records.list', input],
    queryFn: ({ pageParam }) =>
      api.command<Page>(ws, 'records.list', { ...input, ...(pageParam !== undefined ? { after: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next,
    enabled: s.kind === 'table',
  });
  const count = useRead<{ total: number }>(
    'records.count',
    { object, ...(filters.length > 0 ? { filter: filters } : {}), ...(search.trim() !== '' ? { search: search.trim() } : {}) },
    { enabled: s.kind === 'table' },
  );
  const rows = list.data?.pages.flatMap((p) => p.records) ?? [];
  const canCreate = access.canCreate.includes(object);
  const creating = params.get('new') === '1' || prefill !== undefined;
  const openNew = (values?: Record<string, unknown>): void => {
    setPrefill({ ...prefillFromFilters(s.filters, (k) => meta.field(object, k)), ...values });
  };
  const closeNew = (): void => {
    setPrefill(undefined);
    if (params.get('new') === '1') {
      const next = new URLSearchParams(params);
      next.delete('new');
      setParams(next, { replace: true });
    }
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title={
          <>
            {o?.props.labelPlural}
            {count.data !== undefined ? <span className="ew-figures ml-2 font-normal text-ink-faint">{count.data.total}</span> : null}
          </>
        }
        icon={Table2}
        description={o?.props.description}
        actions={
          canCreate ? (
            <Button
              onClick={() => {
                openNew();
              }}
            >
              <Plus aria-hidden />
              New {o?.props.labelSingular.toLowerCase()}
            </Button>
          ) : undefined
        }
      />
      <ViewBar object={object} views={views} search={search} onSearchChange={setSearch} />
      {views.error ? (
        <div className="px-6 pt-3">
          <ErrorNote error={views.error} />
        </div>
      ) : null}
      {list.error ? (
        <div className="px-6 pt-3">
          <ErrorNote error={list.error} />
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {s.kind === 'kanban' ? (
            <Kanban
              object={object}
              state={s}
              filters={filters}
              search={search}
              relationTitle={titles}
              onNew={canCreate ? openNew : undefined}
            />
          ) : (
            <DataGrid
              object={object}
              state={s}
              onStateChange={views.setState}
              rows={rows}
              total={count.data?.total}
              loading={list.isLoading || list.isFetchingNextPage}
              hasMore={list.hasNextPage}
              onLoadMore={() => void list.fetchNextPage()}
              onNew={
                canCreate
                  ? () => {
                      openNew();
                    }
                  : undefined
              }
              relationTitle={titles}
              onOpen={setPeek}
              openId={peek}
            />
          )}
        </div>
        {peek !== undefined ? (
          <RecordPeek
            key={peek}
            object={object}
            id={peek}
            onClose={() => {
              setPeek(undefined);
            }}
          />
        ) : null}
      </div>
      {canCreate && creating ? (
        <CreateRecord object={object} initial={prefill ?? prefillFromFilters(s.filters, (k) => meta.field(object, k))} onClose={closeNew} />
      ) : null}
    </div>
  );
}

/** A record beside the list: change it without losing your place; open its page for more. */
function RecordPeek({ object, id, onClose }: { object: string; id: string; onClose: () => void }): ReactElement {
  const { id: ws } = useWorkspace();
  const record = useRead<RecordJson>('records.get', { object, id });
  return (
    <aside
      aria-label="Record"
      className="flex w-[min(30rem,46%)] shrink-0 flex-col overflow-y-auto border-l border-rule bg-paper shadow-[-12px_0_32px_-24px_rgb(16_17_20/0.25)]"
    >
      <div className="sticky top-0 z-10 flex items-center justify-end gap-1 border-b border-rule bg-paper/95 px-3 py-2 backdrop-blur">
        <Button asChild variant="ghost" size="sm">
          <Link to={`/w/${ws}/o/${object}/${id}`}>
            <Maximize2 aria-hidden />
            Open page
          </Link>
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}>
          <X aria-hidden />
        </Button>
      </div>
      {record.error ? (
        <div className="p-5">
          <ErrorNote error={record.error} />
        </div>
      ) : record.data ? (
        <RecordBody key={`${record.data.id}:${String(record.data.version)}`} record={record.data} compact />
      ) : null}
    </aside>
  );
}

function CreateRecord({
  object,
  initial,
  onClose,
}: {
  object: string;
  initial: Record<string, unknown>;
  onClose: () => void;
}): ReactElement {
  const open = true;
  const onOpenChange = (v: boolean): void => {
    if (!v) onClose();
  };
  const { id: ws, meta } = useWorkspace();
  const o = meta.object(object);
  const fields = meta.formFields(object);
  const form = useRecordForm(fields, undefined, initial);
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
