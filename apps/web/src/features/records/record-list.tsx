import {
  ActionGroup,
  Button,
  Checkbox,
  DropdownMenuItem,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  notify,
  useToast,
} from '@ew/ui/components';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { describeError } from '../../shared/api/client';
import { useRelationTitles } from './views/relation-titles';
import { useMe } from '../../shared/workspace/people';
import { useSession } from '../../shared/workspace/session';
import { NotFound, goneReason } from '../../shared/workspace/not-found';
import { ErrorNote, PageTitle, TitleRow } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { flowStates, type FieldInfo } from '../../shared/metadata/metadata';
import { type RecordJson } from '../../shared/format/values';
import { RecordLoading } from './record-loading';
import { DataGrid } from './views/data-grid';
import { Calendar } from './views/calendar';
import { Kanban } from './views/kanban';
import { useViews } from './views/use-views';
import { ViewBar } from './views/view-bar';
import { prefillFromFilters, toApiFilter } from './views/view-model';
import { RecordFields, useRecordForm } from './record-form';
import { downloadList } from './views/download';
import { ImportSheet } from './views/import-sheet';
import { RecentlyDeleted } from './recently-deleted';
import { RecordFrame } from './page/frame';
import { recordTitle } from '../../shared/metadata/record-title';

interface Page {
  readonly records: RecordJson[];
  readonly next?: string;
}

export function RecordList(): ReactElement {
  const { object = '' } = useParams();
  const { meta, access, can } = useWorkspace();
  const o = meta.object(object);
  if (!o || (access.closed?.includes(object) === true && !can('manageMetadata'))) return <NotFound />;
  // A new object starts fresh: its views, filters and selection never carry over.
  return <ObjectRecords key={object} object={object} />;
}

function ObjectRecords({ object }: { object: string }): ReactElement {
  const { id: ws, meta, access } = useWorkspace();
  const { api } = useSession();
  const [params, setParams] = useSearchParams();
  const views = useViews(object);
  const me = useMe();
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState<Record<string, unknown>>();
  const peek = params.get('peek') ?? undefined;
  const setPeek = (id: string | undefined): void => {
    const next = new URLSearchParams(params);
    if (id === undefined) next.delete('peek');
    else next.set('peek', id);
    next.delete('new');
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
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.records) ?? [], [list.data]);
  const titles = useRelationTitles(
    shown,
    rows.map((r) => r.values),
  );
  // The order people see, so a record's page can offer the previous and next one.
  useEffect(() => {
    try {
      window.sessionStorage.setItem(`ew.list.${ws}.${object}`, JSON.stringify(rows.map((r) => r.id)));
    } catch {
      // Without storage, record pages simply show no previous and next.
    }
  }, [ws, object, rows]);
  const canCreate = access.canCreate.includes(object);
  const download = async (): Promise<void> => {
    try {
      const { limit: _page, ...query } = input;
      const n = await downloadList({
        command: (name, asked) => api.command(ws, name, asked),
        name: o?.props.labelPlural ?? 'Records',
        fields: shown,
        query,
      });
      notify({
        tone: 'settled',
        message: `${n.toLocaleString()} ${(n === 1 ? o?.props.labelSingular : o?.props.labelPlural)?.toLowerCase() ?? 'records'} downloaded`,
      });
    } catch (e) {
      notify({ tone: 'refused', message: describeError(e) });
    }
  };
  const actions = useListActions(object, () => void download());
  // Values a new record starts with: what the filters imply, and fields named in the address
  // (a linked-records block sends "?new=1&tenant=<id>").
  const prefill = (): Record<string, unknown> => {
    const fromParams: Record<string, unknown> = {};
    for (const [k, v] of params) if (meta.field(object, k) !== undefined) fromParams[k] = v;
    return { ...prefillFromFilters(s.filters, (k) => meta.field(object, k), me), ...fromParams };
  };
  const startWith = (values: Record<string, unknown>): void => {
    setCreating({ ...prefill(), ...values });
  };
  const wantsNew = params.get('new') === '1';
  const createOpen = canCreate && (creating !== undefined || wantsNew);
  const closeNew = (): void => {
    setCreating(undefined);
    if (wantsNew) {
      const next = new URLSearchParams();
      for (const [k, v] of params) if (k === 'view') next.set(k, v);
      setParams(next, { replace: true });
    }
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="px-6 pb-2 pt-3.5">
        <TitleRow
          actions={
            <ActionGroup
              label="Actions"
              main={
                canCreate
                  ? {
                      label: `New ${o?.props.labelSingular.toLowerCase() ?? 'record'}`,
                      icon: <Plus aria-hidden />,
                      onSelect: () => {
                        setCreating(prefill());
                      },
                    }
                  : undefined
              }
              menu={actions.menu}
            />
          }
        >
          <PageTitle>{o?.props.labelPlural}</PageTitle>
        </TitleRow>
        {actions.dialogs}
      </header>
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
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {s.kind === 'calendar' ? (
          <Calendar
            object={object}
            state={s}
            filters={filters}
            search={search}
            onOpen={setPeek}
            onNew={canCreate ? startWith : undefined}
          />
        ) : s.kind === 'kanban' ? (
          <Kanban object={object} state={s} filters={filters} search={search} onNew={canCreate ? startWith : undefined} />
        ) : (
          <DataGrid
            object={object}
            state={s}
            onStateChange={views.setState}
            // Until the saved views are known, the open one's columns may still change: no rows are shown in the wrong ones.
            rows={views.loading ? [] : rows}
            total={count.data?.total}
            matching={{ filter: filters, ...(search.trim() !== '' ? { search: search.trim() } : {}) }}
            loading={views.loading || list.isLoading || list.isFetchingNextPage}
            hasMore={list.hasNextPage}
            onLoadMore={() => void list.fetchNextPage()}
            relationTitle={titles}
            onOpen={setPeek}
            openId={peek}
          />
        )}
      </div>
      <Sheet
        open={peek !== undefined}
        onOpenChange={(v) => {
          if (!v) setPeek(undefined);
        }}
      >
        <SheetContent side="right" showCloseButton={false} className={DRAWER} aria-describedby={undefined}>
          <SheetTitle className="sr-only">{o?.props.labelSingular} preview</SheetTitle>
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
        </SheetContent>
      </Sheet>
      {createOpen ? (
        <CreateSheet
          object={object}
          initial={creating ?? prefill()}
          onClose={closeNew}
          onCreated={(r) => {
            closeNew();
            setPeek(r.id);
          }}
        />
      ) : null}
    </div>
  );
}

/** Drawers fill the height of the window from the right, like every Sheet. */
const DRAWER = 'gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[520px]';

/** A record in the preview drawer: change it without losing your place; open its page for more. */
/** The list's own menu (where its object is built, an import, what was deleted) and what its items open. */
function useListActions(object: string, onDownload: () => void): { readonly menu: ReactElement; readonly dialogs: ReactElement } {
  const { id: ws, can, access } = useWorkspace();
  const navigate = useNavigate();
  const [deletedOpen, setDeletedOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const canImport = access.canCreate.includes(object);
  return {
    menu: (
      <>
        {can('manageMetadata') ? (
          <DropdownMenuItem onSelect={() => void navigate(`/w/${ws}/builder/${object}`)}>Change fields and stages</DropdownMenuItem>
        ) : null}
        {canImport ? (
          <DropdownMenuItem
            onSelect={() => {
              setImportOpen(true);
            }}
          >
            Import from Excel or CSV
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={onDownload}>Download as Excel</DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            setDeletedOpen(true);
          }}
        >
          Recently deleted
        </DropdownMenuItem>
      </>
    ),
    dialogs: (
      <>
        <RecentlyDeleted object={object} open={deletedOpen} onOpenChange={setDeletedOpen} />
        {canImport ? <ImportSheet object={object} open={importOpen} onOpenChange={setImportOpen} /> : null}
      </>
    ),
  };
}

function RecordPeek({ object, id, onClose }: { object: string; id: string; onClose: () => void }): ReactElement {
  const { meta } = useWorkspace();
  const record = useRead<RecordJson>('records.get', { object, id });
  const name = meta.object(object)?.props.labelSingular.toLowerCase() ?? 'record';
  const [editing, setEditing] = useState(false);
  return (
    <div className="flex h-full min-h-0 flex-col">
      {record.error ? (
        <div className="p-5">
          <ErrorNote error={goneReason(record.error, name) ?? record.error} />
        </div>
      ) : record.data ? (
        editing ? (
          <EditPanel
            record={record.data}
            onDone={() => {
              setEditing(false);
            }}
          />
        ) : (
          <RecordFrame
            key={record.data.id}
            loaded={record.data}
            variant="drawer"
            onClose={onClose}
            onEdit={() => {
              setEditing(true);
            }}
          />
        )
      ) : (
        <RecordLoading object={object} variant="drawer" />
      )}
    </div>
  );
}

/** A record's fields as a form in the drawer; only what changed is sent, at the version shown. */
function EditPanel({ record, onDone }: { record: RecordJson; onDone: () => void }): ReactElement {
  const { meta } = useWorkspace();
  const o = meta.object(record.object);
  const fields = meta.formFields(record.object);
  const form = useRecordForm(fields, record.values);
  const update = useWrite<{ object: string; id: string; version: number; values: Record<string, unknown> }, RecordJson>('records.update');
  const toast = useToast();
  const label = o?.props.labelSingular.toLowerCase() ?? 'record';
  const save = (): void => {
    const values = form.collect();
    if (!values) return;
    if (Object.keys(values).length === 0) {
      onDone();
      return;
    }
    update.mutate(
      { object: record.object, id: record.id, version: record.version, values },
      {
        onSuccess: () => {
          toast({ tone: 'settled', message: 'Changes saved' });
          onDone();
        },
      },
    );
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-start gap-2 border-b border-hairline px-6 pb-4 pt-5">
        <div className="flex-1">
          <h2 className="text-lg font-semibold tracking-tight">Edit {label}</h2>
          <p className="mt-1 text-ink-muted">{recordTitle(meta, record)}</p>
        </div>
      </div>
      <form
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-[22px]"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <RecordFields fields={fields} form={form} record={record.id} />
        <button type="submit" hidden aria-hidden tabIndex={-1} />
        {update.error ? (
          <p role="alert" className="rounded-lg bg-refused-soft px-3 py-2 text-sm text-refused">
            {describeError(update.error)}
          </p>
        ) : null}
      </form>
      <div className="flex justify-end gap-2 border-t border-hairline px-6 py-3.5">
        <Button variant="outline" className="h-9 rounded-[9px] px-3.5" onClick={onDone}>
          Cancel
        </Button>
        <Button className="h-9 rounded-[9px] px-4 font-semibold" disabled={update.isPending} onClick={save}>
          {update.isPending ? 'Saving' : 'Save changes'}
        </Button>
      </div>
    </div>
  );
}

/** A new record in a drawer: needed fields first; "Create another" keeps the drawer open. */
function CreateSheet({
  object,
  initial,
  onClose,
  onCreated,
}: {
  object: string;
  initial: Record<string, unknown>;
  onClose: () => void;
  onCreated: (r: RecordJson) => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const o = meta.object(object);
  const all = meta.formFields(object);
  const fields = [...all.filter((f) => f.props.required === true), ...all.filter((f) => f.props.required !== true)];
  const form = useRecordForm(fields, undefined, initial);
  const create = useWrite<{ object: string; values: Record<string, unknown>; id: string }, RecordJson>('records.create');
  const toast = useToast();
  const [another, setAnother] = useState(false);
  // An id chosen here makes a retried save safe: the same id never creates twice.
  const [id, setId] = useState(() => crypto.randomUUID());
  const label = o?.props.labelSingular ?? 'Record';
  const flow = meta.flows(object)[0];
  const first = flow !== undefined ? flowStates(flow)[0]?.label : undefined;
  const save = (): void => {
    const values = form.collect();
    if (!values) return;
    create.mutate(
      { object, values, id },
      {
        onSuccess: (r) => {
          toast({ tone: 'settled', message: `${label} created` });
          if (another) {
            form.reset();
            setId(crypto.randomUUID());
          } else onCreated(r);
        },
      },
    );
  };
  return (
    <Sheet
      open
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
    >
      <SheetContent side="right" className={DRAWER}>
        <SheetHeader className="gap-1 border-b border-hairline px-6 pb-4 pt-5">
          <SheetTitle className="text-lg font-semibold tracking-tight">New {label.toLowerCase()}</SheetTitle>
          <SheetDescription>
            {first !== undefined ? `It starts as ${first}. ` : ''}
            {fields.some((f) => f.props.required === true) ? 'Fields marked * are needed.' : ''}
          </SheetDescription>
        </SheetHeader>
        <form
          id="create-record"
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-[22px]"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <RecordFields fields={fields} form={form} />
          <button type="submit" hidden aria-hidden tabIndex={-1} />
          {create.error ? (
            <p role="alert" className="rounded-lg bg-refused-soft px-3 py-2 text-sm text-refused">
              {describeError(create.error)}
            </p>
          ) : null}
        </form>
        <SheetFooter className="flex-row items-center gap-2 border-t border-hairline px-6 py-3.5">
          <label className="mr-auto flex items-center gap-2 text-sm text-ink-muted">
            <Checkbox
              checked={another}
              onCheckedChange={(v) => {
                setAnother(v === true);
              }}
            />
            Create another
          </label>
          <SheetClose asChild>
            <Button variant="outline" className="h-9 rounded-[9px] px-3.5">
              Cancel
            </Button>
          </SheetClose>
          <Button type="button" className="h-9 rounded-[9px] px-4 font-semibold" onClick={save} disabled={create.isPending}>
            {create.isPending ? 'Creating' : `Create ${label.toLowerCase()}`}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
