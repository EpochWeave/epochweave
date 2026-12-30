import { Button, Loading, TextSkeleton, Textarea, cn, formatMoney, useToast } from '@ew/ui/components';
import { startingValue, type LayoutElement } from '@ew/shared/contracts';
import { ArrowRight, Check, CircleDot, MessageSquare, Pencil, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { describeError } from '../../../shared/api/client';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '../../../shared/workspace/session';
import { useRead, useWorkspace, useWrite } from '../../../shared/workspace/workspace';
import { BLOCK_LABEL, pictureKind } from '../../../shared/metadata/layout';
import { NUMERIC, filledByPlatform, type FieldInfo } from '../../../shared/metadata/metadata';
import { todayIn } from '../../../shared/format/periods';
import { RowsLoading } from '../fields/value-loading';
import { documentTables, lineColumns, linesObject, linkOf, relatedColumns, totalColumns } from './block-columns';
import { BlockFrame } from './block-frame';
import { MessagesLoading, RunsLoading, TableLoading, TimelineLoading } from './block-loading';
import { useFreeNote } from './free-note';
import { useRecordRights, useRightsFor } from './use-record';
import { asText, displayValue, fromDraft, sumAmounts, toDraft, type Draft, type RecordJson } from '../../../shared/format/values';
import { CreateSheet } from '../create-sheet';
import { ImportSheet } from '../views/import-sheet';
import { LinkChip, OptionPill, RecordAvatar } from '../../../shared/ui/option-mark';
import { FieldInput } from '../fields/field-input';
import { useRelationTitles } from '../views/relation-titles';
import { useWho } from './stage';
import { formatMoment } from '../../../shared/format/dates';
import { recordTitle } from '../../../shared/metadata/record-title';

interface Page {
  readonly records: RecordJson[];
}

/** Draw one block of a record layout. */
export function Block({
  element,
  record,
  compact,
}: {
  element: LayoutElement;
  record: RecordJson;
  compact?: boolean;
}): ReactElement | null {
  switch (element.block) {
    case 'highlights':
      return <Highlights element={element} record={record} />;
    case 'related':
      return <Related element={element} record={record} />;
    case 'lines':
      return <LinesBlock element={element} record={record} />;
    case 'document':
      return <DocumentBlock element={element} record={record} />;
    case 'conversation':
      return <Conversation element={element} record={record} />;
    case 'timeline':
      return <Timeline record={record} {...(compact === true ? { limit: 5 } : {})} />;
    case 'runs':
      return <Runs record={record} />;
    default:
      return null;
  }
}

/** Up to four figures: values of the record, or how many related records there are. */
function Highlights({ element, record }: { element: LayoutElement; record: RecordJson }): ReactElement {
  const { meta, settings } = useWorkspace();
  const titles = useRelationTitles(
    (element.figures ?? [])
      .flatMap((f) => (f.field !== undefined ? [meta.field(record.object, f.field)] : []))
      .filter((f): f is FieldInfo => f !== undefined),
    [record.values],
  );
  const figures = (element.figures ?? []).filter((f) => f.field === undefined || meta.field(record.object, f.field) !== undefined);
  return (
    <BlockFrame {...(element.label !== undefined ? { title: element.label } : {})} bare>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-2">
        {figures.map((fig) => {
          if (fig.count !== undefined) return <CountFigure key={fig.id} object={fig.count} record={record} label={fig.label} />;
          const f = meta.field(record.object, fig.field ?? '');
          if (!f) return null;
          const v = displayValue(f.props, record.values[f.props.key], { timeZone: settings.timeZone, relationTitle: titles });
          return (
            <div key={fig.id} className="rounded-[10px] bg-sunken px-3 py-2.5">
              <dt className="truncate text-xs text-ink-muted">{fig.label ?? f.props.label}</dt>
              <dd className="ew-figures mt-0.5 truncate text-[18px] font-semibold text-ink">{v || '—'}</dd>
            </div>
          );
        })}
      </dl>
    </BlockFrame>
  );
}

function CountFigure({ object, record, label }: { object: string; record: RecordJson; label?: string | undefined }): ReactElement | null {
  const { meta } = useWorkspace();
  const via = meta.allFields(object).find((f) => f.props.type === 'relation' && f.props.target === record.object);
  const o = meta.object(object);
  const n = useRead<{ total: number }>(
    'records.count',
    { object, filter: [{ field: via?.props.key ?? '', op: 'eq', value: record.id }] },
    { enabled: via !== undefined },
  );
  if (!via || !o) return null;
  return (
    <div className="rounded-[10px] bg-sunken px-3 py-2.5">
      <dt className="truncate text-xs text-ink-muted">{label ?? o.props.labelPlural}</dt>
      <dd className="ew-figures mt-0.5 text-[18px] font-semibold text-ink">
        {n.isLoading ? <TextSkeleton className="w-8" /> : (n.data?.total ?? '—')}
      </dd>
    </div>
  );
}

/** Linked records shown at first. */
const FIRST = 50;
/** Linked records fetched at most; beyond them the list itself is the place to look. */
const MOST = 5000;

/** Every record of the object that links to this one: a total is of all of them, not of a first page. */
function useLinked(object: string, via: FieldInfo | undefined, record: RecordJson) {
  const { id: ws } = useWorkspace();
  const { api } = useSession();
  const input = { object, filter: [{ field: via?.props.key ?? '', op: 'eq', value: record.id }], limit: 500 };
  return useQuery({
    queryKey: [ws, 'records.list', 'linked', input],
    enabled: via !== undefined && object !== '',
    queryFn: async () => {
      const records: RecordJson[] = [];
      let after: string | undefined;
      do {
        const page = await api.command<{ records: RecordJson[]; next?: string }>(ws, 'records.list', {
          ...input,
          ...(after !== undefined ? { after } : {}),
        });
        records.push(...page.records);
        after = page.next;
      } while (after !== undefined && records.length < MOST);
      return { records, more: after !== undefined };
    },
  });
}

/** Records of another object that link to this one, with totals for money columns. */
function Related({ element, record }: { element: LayoutElement; record: RecordJson }): ReactElement | null {
  const { id: ws, meta, settings, access } = useWorkspace();
  const other = element.object ?? '';
  const o = meta.object(other);
  const via = linkOf(meta, other, record.object, element.via);
  const columns = relatedColumns(meta, element, via);
  const list = useLinked(o ? other : '', via, record);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const every = list.data?.records ?? [];
  const rows = open ? every : every.slice(0, FIRST);
  const titles = useRelationTitles(
    columns,
    rows.map((r) => r.values),
  );
  if (!o || !via) return null;
  const money = totalColumns(meta, other, columns);
  // In half a page the third of four columns gives way, so that the amount at the end still shows.
  const gives = (i: number): string | false => columns.length > 3 && i === 2 && 'sm:@max-md:hidden';
  const canCreate = element.add !== false && access.canCreate.includes(other);
  return (
    <BlockFrame
      title={element.label ?? o.props.labelPlural}
      action={
        canCreate ? (
          <Button
            variant="ghost"
            size="xs"
            className="text-xs font-semibold text-thread"
            onClick={() => {
              setAdding(true);
            }}
          >
            <Plus aria-hidden />
            Add {o.props.labelSingular.toLowerCase()}
          </Button>
        ) : undefined
      }
    >
      {list.isLoading ? (
        <Loading label={`Loading ${o.props.labelPlural.toLowerCase()}`}>
          <TableLoading columns={columns} />
        </Loading>
      ) : rows.length === 0 ? (
        <p className="rounded-[10px] border border-dashed border-rule px-3 py-3 text-ink-muted">
          No {o.props.labelPlural.toLowerCase()} yet.
        </p>
      ) : (
        <div className="@container relative overflow-x-auto rounded-[10px] border border-hairline">
          <table className="cards-on-phone w-full text-sm">
            <thead>
              <tr className="border-b border-hairline bg-head-band text-left text-xs text-ink-muted">
                {columns.map((c, i) => (
                  <th key={c.id} scope="col" className={cn('px-3 py-2 font-medium', c.props.type === 'money' && 'text-right', gives(i))}>
                    {c.props.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-neutral-soft last:border-b-0 hover:bg-sunken">
                  {columns.map((c, i) => (
                    <td
                      key={c.id}
                      data-label={i > 0 ? c.props.label : undefined}
                      className={cn(
                        'px-3 py-2',
                        (i === 0 || c.props.type === 'money') && 'whitespace-nowrap',
                        c.props.type === 'money' && 'ew-figures text-right',
                        gives(i),
                      )}
                    >
                      {i === 0 ? (
                        <Link to={`/w/${ws}/o/${other}/${r.id}`} className="font-medium text-ink hover:underline">
                          {displayValue(c.props, r.values[c.props.key], { timeZone: settings.timeZone, relationTitle: titles }) ||
                            recordTitle(meta, r)}
                        </Link>
                      ) : (
                        <Cell field={c} value={r.values[c.props.key]} titles={titles} />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {money.length > 0 && list.data?.more !== true ? (
              <tfoot>
                <tr className="border-t border-hairline bg-head-band font-semibold">
                  {columns.map((c, i) => (
                    <td
                      key={c.id}
                      data-label={money.includes(c) ? c.props.label : undefined}
                      className={cn(
                        'px-3 py-2',
                        (i === 0 || c.props.type === 'money') && 'whitespace-nowrap',
                        c.props.type === 'money' && 'ew-figures text-right',
                        gives(i),
                      )}
                    >
                      {i === 0
                        ? 'Total'
                        : money.includes(c)
                          ? sumAmounts(every.map((r) => r.values[c.props.key]))
                              .map((m) => formatMoney(m))
                              .join(' + ')
                          : ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            ) : null}
          </table>
          {rows.length < every.length ? (
            <Button
              variant="ghost"
              size="sm"
              className="w-full rounded-t-none border-t border-hairline"
              onClick={() => {
                setOpen(true);
              }}
            >
              Show all {every.length.toLocaleString()}
            </Button>
          ) : list.data?.more === true ? (
            <p className="border-t border-hairline px-3 py-2 text-ink-muted">
              The first {every.length.toLocaleString()}.{' '}
              <Link to={`/w/${ws}/o/${other}`} className="font-medium text-ink underline">
                See the rest under {o.props.labelPlural}
              </Link>
            </p>
          ) : null}
        </div>
      )}
      {/* Over the page, so that whoever adds one is still where they were. */}
      {adding ? (
        <CreateSheet
          object={other}
          initial={{ [via.props.key]: record.id }}
          onClose={() => {
            setAdding(false);
          }}
          onCreated={() => {
            setAdding(false);
          }}
        />
      ) : null}
    </BlockFrame>
  );
}

/** A value in a small table: choices as pills, links as chips. */
function Cell({ field, value, titles }: { field: FieldInfo; value: unknown; titles: (id: string) => string | undefined }): ReactElement {
  const { meta, settings } = useWorkspace();
  const text = displayValue(field.props, value, { timeZone: settings.timeZone, relationTitle: titles });
  if (text === '') return <span className="text-ink-faint">—</span>;
  if ((field.props.type === 'select' || field.props.type === 'status') && typeof value === 'string')
    return <OptionPill color={field.props.options?.find((o) => o.id === value)?.color}>{text}</OptionPill>;
  if (field.props.type === 'relation') return <LinkChip picture={pictureKind(meta, field.props.target ?? '')}>{text}</LinkChip>;
  return <span>{text}</span>;
}

/** A document's lines, editable in place: click a line to change it, add a line at the end. */
function LinesBlock({ element, record }: { element: LayoutElement; record: RecordJson }): ReactElement | null {
  const { meta, access } = useWorkspace();
  const rights = useRecordRights();
  const [importing, setImporting] = useState(false);
  const kid = linesObject(meta, record.object, element);
  if (!kid) return null;
  // Lines can come from a file too (a bank statement), into a document that is still open.
  const canImport = access.canCreate.includes(kid.object.props.key) && rights.update;
  return (
    <BlockFrame
      title={element.label ?? kid.object.props.labelPlural}
      action={
        canImport ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setImporting(true);
            }}
          >
            <Upload aria-hidden />
            Import lines
          </Button>
        ) : undefined
      }
    >
      <LinesTable object={kid.object.props.key} via={kid.via.props.key} record={record} columns={element.columns} totals={element.totals} />
      {canImport ? (
        <ImportSheet
          object={kid.object.props.key}
          fixed={{ [kid.via.props.key]: record.id }}
          open={importing}
          onOpenChange={setImporting}
        />
      ) : null}
    </BlockFrame>
  );
}

function LinesTable({
  object,
  via,
  record,
  columns: chosen,
  totals,
  heading,
  paper,
}: {
  object: string;
  via: string;
  record: RecordJson;
  columns?: readonly string[] | undefined;
  totals?: readonly string[] | undefined;
  /** What it lists, where there are several tables. One that stays empty is left out. */
  heading?: string | undefined;
  paper?: boolean;
}): ReactElement | null {
  const { id: ws, meta, settings, access } = useWorkspace();
  const calculated = meta.calculatedFields(object);
  // A line with parts of its own (what came back of it) has a page worth opening.
  const opens = paper !== true && meta.children(object).length > 0;
  const columns = lineColumns(meta, object, via, chosen);
  const list = useRead<Page>('records.list', { object, filter: [{ field: via, op: 'eq', value: record.id }], limit: 500 });
  const titles = useRelationTitles(
    columns,
    (list.data?.records ?? []).map((r) => r.values),
  );
  const rows = [...(list.data?.records ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const [editing, setEditing] = useState<string>();
  // Lines belong to the record: changing them needs rights on it as well as on the lines.
  const rights = useRecordRights();
  const canAdd = access.canCreate.includes(object) && rights.update;
  const capacity = meta.object(object)?.props.capacity;
  const [picking, setPicking] = useState<string>();
  const freeNote = useFreeNote(object, via, record, [...rows.map((r) => r.values[capacity?.resource ?? '']), picking]);
  const wanted = (r: RecordJson): number => (capacity?.quantity === undefined ? 1 : Number(r.values[capacity.quantity] ?? 0));
  const totalFields = (totals ?? []).map((k) => meta.field(record.object, k)).filter((f): f is FieldInfo => f !== undefined);
  const shown = (c: FieldInfo, r: RecordJson): string =>
    displayValue(c.props, r.values[c.props.key], { timeZone: settings.timeZone, relationTitle: titles });
  const right = (f: FieldInfo): boolean => NUMERIC.has(f.props.type);
  if (heading !== undefined && !canAdd && !list.isLoading && rows.length === 0) return null;
  return (
    <div className={cn('relative min-w-0 overflow-x-auto', paper !== true && 'rounded-xl border border-rule')}>
      {heading !== undefined ? <p className="pb-1 text-sm font-semibold text-ink">{heading}</p> : null}
      <table className="cards-on-phone w-full text-sm">
        <thead>
          <tr
            className={cn(
              'text-left text-xs text-ink-muted',
              paper === true ? 'border-b-[1.5px] border-ink' : 'border-b border-rule bg-sunken/60',
            )}
          >
            {columns.map((c) => (
              <th key={c.id} scope="col" className={cn('py-2 font-medium', paper === true ? 'px-1' : 'px-3', right(c) && 'text-right')}>
                {c.props.label}
              </th>
            ))}
            <th scope="col" className="w-16">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) =>
            editing === r.id ? (
              <LineEditor
                key={r.id}
                object={object}
                columns={columns}
                calculated={calculated}
                record={r}
                values={{}}
                note={freeNote}
                onPick={setPicking}
                onDone={() => {
                  setEditing(undefined);
                }}
              />
            ) : (
              <tr key={r.id} className="group border-b border-rule last:border-b-0">
                {columns.map((c, i) => (
                  <td
                    key={c.id}
                    data-label={i > 0 ? c.props.label : undefined}
                    className={cn('py-2', paper === true ? 'px-1' : 'px-3', right(c) && 'ew-figures text-right')}
                  >
                    {opens && i === 0 ? (
                      <Link to={`/w/${ws}/o/${object}/${r.id}`} className="font-medium text-ink hover:underline">
                        {shown(c, r) || recordTitle(meta, r)}
                      </Link>
                    ) : (
                      shown(c, r) || <span className="text-ink-faint">—</span>
                    )}
                    {freeNote(c.props.key, r.values[c.props.key], wanted(r))}
                  </td>
                ))}
                <td className="px-2 py-1 text-right">
                  {rights.update ? (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Change line ${recordTitle(meta, r)}`}
                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                      onClick={() => {
                        setEditing(r.id);
                      }}
                    >
                      <Pencil aria-hidden />
                    </Button>
                  ) : null}
                </td>
              </tr>
            ),
          )}
          {editing === 'new' ? (
            <LineEditor
              object={object}
              columns={columns}
              calculated={calculated}
              values={{ [via]: record.id }}
              note={freeNote}
              onPick={setPicking}
              onDone={() => {
                setEditing(undefined);
              }}
            />
          ) : null}
          {list.isLoading ? (
            <RowsLoading meta={meta} columns={columns} cell={cn('py-2', paper === true ? 'px-1' : 'px-3')} />
          ) : rows.length === 0 && editing !== 'new' ? (
            <tr>
              <td colSpan={columns.length + 1} className="px-3 py-4 text-ink-muted">
                No lines yet.
              </td>
            </tr>
          ) : null}
        </tbody>
        {totalFields.length > 0 ? (
          <tfoot>
            {totalFields.map((f) => (
              <tr
                key={f.id}
                className={cn('max-sm:flex! max-sm:justify-between', paper === true ? '' : 'border-t border-rule bg-sunken/40')}
              >
                <td
                  colSpan={Math.max(1, columns.length - 1)}
                  className={cn('py-2 text-right font-semibold', paper === true ? 'px-1' : 'px-3')}
                >
                  {f.props.label}
                </td>
                <td className={cn('ew-figures py-2 text-right font-semibold whitespace-nowrap', paper === true ? 'px-1' : 'px-3')}>
                  {displayValue(f.props, record.values[f.props.key], { timeZone: settings.timeZone }) || '—'}
                </td>
                <td />
              </tr>
            ))}
          </tfoot>
        ) : null}
      </table>
      {canAdd && editing !== 'new' ? (
        <Button
          variant="ghost"
          size="sm"
          className="mt-1 text-thread"
          onClick={() => {
            setEditing('new');
          }}
        >
          <Plus aria-hidden />
          Add line
        </Button>
      ) : null}
    </div>
  );
}

/** One line being changed or added: Enter saves, Escape cancels. Calculated columns fill in on save. */
function LineEditor({
  object,
  columns,
  calculated,
  record,
  values,
  note,
  onPick,
  onDone,
}: {
  object: string;
  columns: readonly FieldInfo[];
  calculated: ReadonlySet<string>;
  record?: RecordJson;
  values: Record<string, unknown>;
  /** What to say under a picked record, such as how many are free. */
  note: (field: string, picked: unknown) => ReactElement | undefined;
  onPick: (id: string) => void;
  onDone: () => void;
}): ReactElement {
  const { meta, settings } = useWorkspace();
  const today = todayIn(settings.timeZone);
  const mine = (c: FieldInfo): boolean => !calculated.has(c.props.key) && !filledByPlatform(c.props);
  // What a line must have and these columns leave out (a document prints no account) is asked for below it.
  const [unshown] = useState(() =>
    meta
      .fields(object)
      .filter(
        (f) =>
          f.props.required === true &&
          mine(f) &&
          f.props.fillFrom === undefined &&
          !columns.some((c) => c.id === f.id) &&
          (values[f.props.key] ?? record?.values[f.props.key] ?? null) === null,
      ),
  );
  const typed = [...columns.filter(mine), ...unshown];
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(
      typed.map((c) => [c.props.key, toDraft(c.props, record ? record.values[c.props.key] : startingValue(c.props, today))]),
    ),
  );
  const [error, setError] = useState<string>();
  const create = useWrite<{ object: string; values: Record<string, unknown> }, RecordJson>('records.create');
  const update = useWrite<{ object: string; id: string; version: number; values: Record<string, unknown> }, RecordJson>('records.update');
  const remove = useWrite<{ object: string; id: string; version: number }>('records.delete', { gone: (i) => i.id });
  const busy = create.isPending || update.isPending || remove.isPending;
  const save = (): void => {
    const out: Record<string, unknown> = { ...values };
    for (const c of typed) {
      const p = fromDraft(c.props, drafts[c.props.key] ?? '');
      if (!p.ok) {
        setError(`${c.props.label}: ${p.error}`);
        return;
      }
      out[c.props.key] = p.value;
    }
    const done = {
      onSuccess: onDone,
      onError: (e: unknown) => {
        setError(describeError(e));
      },
    };
    if (record) update.mutate({ object, id: record.id, version: record.version, values: out }, done);
    else create.mutate({ object, values: out }, done);
  };
  return (
    <>
      <tr
        className="border-b border-rule bg-sunken/60"
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            save();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onDone();
          }
        }}
      >
        {columns.map((c, i) => (
          <td key={c.id} data-label={c.props.label} className="px-1.5 py-1.5 align-top">
            {calculated.has(c.props.key) || filledByPlatform(c.props) ? (
              <span className="block px-1.5 pt-1.5 text-right text-xs text-ink-faint">Calculated</span>
            ) : (
              <FieldInput
                field={c}
                value={drafts[c.props.key] ?? ''}
                record={record?.id}
                beside={{ ...values, ...drafts }}
                control={{ id: `line-${record?.id ?? 'new'}-${c.props.key}`, 'aria-label': c.props.label, ...(i === 0 ? {} : {}) }}
                onChange={(d) => {
                  setDrafts((x) => ({ ...x, [c.props.key]: d }));
                  setError(undefined);
                  if (c.props.type === 'relation' && typeof d === 'string') onPick(d);
                }}
              />
            )}
            {note(c.props.key, drafts[c.props.key])}
          </td>
        ))}
        <td className="px-1 py-1.5 align-top">
          <div className="flex justify-end gap-0.5">
            <Button size="icon-xs" aria-label="Save line" disabled={busy} onClick={save}>
              <Check aria-hidden />
            </Button>
            {record ? (
              <DeleteLine
                record={record}
                disabled={busy}
                onDelete={() => {
                  remove.mutate(
                    { object, id: record.id, version: record.version },
                    {
                      onSuccess: onDone,
                      onError: (e) => {
                        setError(describeError(e));
                      },
                    },
                  );
                }}
              />
            ) : (
              <Button size="icon-xs" variant="ghost" aria-label="Cancel" onClick={onDone}>
                <X aria-hidden />
              </Button>
            )}
          </div>
        </td>
      </tr>
      {unshown.length > 0 ? (
        <tr className="border-b border-rule bg-sunken/60">
          <td colSpan={columns.length + 1} className="px-1.5 pb-2">
            <div className="flex flex-wrap gap-3">
              {unshown.map((f) => (
                <div key={f.id} className="flex min-w-48 flex-col gap-1">
                  <label htmlFor={`line-${record?.id ?? 'new'}-${f.props.key}`} className="text-xs text-ink-muted">
                    {f.props.label}
                  </label>
                  <FieldInput
                    field={f}
                    value={drafts[f.props.key] ?? ''}
                    record={record?.id}
                    beside={{ ...values, ...drafts }}
                    control={{ id: `line-${record?.id ?? 'new'}-${f.props.key}` }}
                    onChange={(d) => {
                      setDrafts((x) => ({ ...x, [f.props.key]: d }));
                      setError(undefined);
                    }}
                  />
                </div>
              ))}
            </div>
          </td>
        </tr>
      ) : null}
      {error !== undefined ? (
        <tr>
          <td colSpan={columns.length + 1} role="alert" className="px-3 pb-2 text-sm text-refused">
            {error}
          </td>
        </tr>
      ) : null}
    </>
  );
}

/** Offered to those who may delete the line. */
function DeleteLine({ record, disabled, onDelete }: { record: RecordJson; disabled: boolean; onDelete: () => void }): ReactElement | null {
  const rights = useRightsFor(record);
  return rights.delete ? (
    <Button size="icon-xs" variant="ghost" aria-label="Delete line" disabled={disabled} onClick={onDelete}>
      <Trash2 aria-hidden />
    </Button>
  ) : null;
}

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
function DocumentBlock({ element, record }: { element: LayoutElement; record: RecordJson }): ReactElement {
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

/** Messages of a work item, oldest first, with a box to add one. */
function Conversation({ element, record }: { element: LayoutElement; record: RecordJson }): ReactElement | null {
  const { meta, settings, access } = useWorkspace();
  const kid =
    element.object !== undefined
      ? meta.children(record.object).find((k) => k.object.props.key === element.object)
      : meta.children(record.object).find((k) => meta.fields(k.object.props.key).some((f) => f.props.type === 'longText'));
  const text = kid ? meta.fields(kid.object.props.key).find((f) => f.props.type === 'longText') : undefined;
  const list = useRead<Page>(
    'records.list',
    { object: kid?.object.props.key ?? '', filter: [{ field: kid?.via.props.key ?? '', op: 'eq', value: record.id }], limit: 500 },
    { enabled: kid !== undefined },
  );
  const who = useWho();
  const send = useWrite<{ object: string; values: Record<string, unknown> }, RecordJson>('records.create');
  const [draft, setDraft] = useState('');
  const toast = useToast();
  if (!kid || !text) return null;
  const messages = [...(list.data?.records ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const when = (at: string): string => formatMoment(at, settings.timeZone, 'recent');
  const submit = (): void => {
    if (draft.trim() === '') return;
    send.mutate(
      { object: kid.object.props.key, values: { [kid.via.props.key]: record.id, [text.props.key]: draft.trim() } },
      {
        onSuccess: () => {
          setDraft('');
        },
        onError: (e) => {
          toast({ tone: 'refused', message: describeError(e) });
        },
      },
    );
  };
  return (
    <BlockFrame title={element.label ?? BLOCK_LABEL.conversation}>
      {list.isLoading ? (
        <Loading label="Loading messages">
          <MessagesLoading />
        </Loading>
      ) : null}
      <ol className="flex flex-col gap-4">
        {messages.length === 0 && !list.isLoading ? (
          <li className="flex items-center gap-2 rounded-xl border border-dashed border-rule px-4 py-4 text-sm text-ink-muted">
            <MessageSquare aria-hidden className="size-4" />
            No messages yet.
          </li>
        ) : null}
        {messages.map((m) => {
          const name = who(m.createdBy);
          return (
            <li key={m.id} className="flex gap-3">
              <RecordAvatar name={name} kind="person" size="md" />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-ink-muted">
                  <span className="font-semibold text-ink">{name}</span> · {when(m.createdAt)}
                </p>
                <p className="mt-1 whitespace-pre-line rounded-xl rounded-tl-sm bg-sunken px-3.5 py-2.5 text-ink">
                  {asText(m.values[text.props.key])}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      {access.canCreate.includes(kid.object.props.key) ? (
        <form
          className="mt-2 flex flex-col gap-2 rounded-xl border border-rule p-2 focus-within:border-thread"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Textarea
            aria-label="Write a message"
            placeholder="Write a message"
            value={draft}
            rows={2}
            className="border-0 shadow-none focus-visible:ring-0"
            onChange={(e) => {
              setDraft(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="flex items-center justify-between">
            <span className="px-1 text-xs text-ink-faint">Ctrl Enter sends</span>
            <Button type="submit" size="sm" disabled={send.isPending || draft.trim() === ''}>
              Send
              <ArrowRight aria-hidden />
            </Button>
          </div>
        </form>
      ) : null}
    </BlockFrame>
  );
}

interface HistoryEntry {
  readonly at: string;
  readonly actor: { type: string; id: string };
  readonly action: string;
  readonly before: Record<string, unknown> | null;
  readonly after: Record<string, unknown> | null;
}

/** Who changed the record, when, and what changed; stage moves stand out. */
function Timeline({ record, limit }: { record: RecordJson; limit?: number }): ReactElement {
  const { meta, settings } = useWorkspace();
  const history = useRead<HistoryEntry[]>('records.history', { object: record.object, id: record.id, v: record.version });
  const fields = meta.allFields(record.object);
  const titles = useRelationTitles(
    fields,
    (history.data ?? []).flatMap((h) => [h.before ?? {}, h.after ?? {}]),
  );
  const who = useWho();
  const ctx = { timeZone: settings.timeZone, relationTitle: titles };
  const when = (at: string): string => formatMoment(at, settings.timeZone, 'recent');
  const all = [...(history.data ?? [])].reverse();
  const entries = limit !== undefined ? all.slice(0, limit) : all;
  const status = new Set(fields.filter((f) => f.props.type === 'status').map((f) => f.props.key));
  return (
    <BlockFrame title={BLOCK_LABEL.timeline}>
      {history.isLoading ? (
        <Loading label="Loading the history">
          <TimelineLoading {...(limit !== undefined ? { entries: limit } : {})} />
        </Loading>
      ) : null}
      <ol className="flex flex-col">
        {entries.map((h, i) => {
          const changed = fields.filter(
            (f) => JSON.stringify(h.before?.[f.props.key] ?? null) !== JSON.stringify(h.after?.[f.props.key] ?? null),
          );
          const moved = changed.find((f) => status.has(f.props.key));
          return (
            <li key={`${h.at}:${String(i)}`} className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 pb-4 last:pb-0">
              <span
                aria-hidden
                className={cn(
                  'mt-0.5 grid size-7 place-items-center rounded-full',
                  moved
                    ? 'bg-attention-soft text-attention'
                    : h.action === 'create'
                      ? 'bg-settled-soft text-settled'
                      : 'bg-sunken text-ink-muted',
                )}
              >
                {moved ? (
                  <ArrowRight className="size-3.5" />
                ) : h.action === 'create' ? (
                  <Sparkles className="size-3.5" />
                ) : (
                  <CircleDot className="size-3.5" />
                )}
              </span>
              <div className="min-w-0 text-sm">
                <p className="text-ink">
                  <span className="font-semibold">{who(h.actor)}</span>{' '}
                  {h.action === 'create'
                    ? 'created it'
                    : h.action === 'delete'
                      ? 'deleted it'
                      : moved
                        ? `moved it to ${displayValue(moved.props, h.after?.[moved.props.key], ctx)}`
                        : 'changed it'}
                </p>
                <p className="text-xs text-ink-muted">{when(h.at)}</p>
                {h.action !== 'create' && !moved && changed.length > 0 ? (
                  <ul className="mt-1 text-ink-muted">
                    {changed.slice(0, 4).map((f) => (
                      <li key={f.id} className="truncate">
                        {f.props.label}: {displayValue(f.props, h.before?.[f.props.key], ctx) || 'empty'} →{' '}
                        <span className="text-ink">{displayValue(f.props, h.after?.[f.props.key], ctx) || 'empty'}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </li>
          );
        })}
        {entries.length === 0 && !history.isLoading ? <li className="text-sm text-ink-muted">Nothing yet.</li> : null}
      </ol>
    </BlockFrame>
  );
}

const RUN_TONE = {
  running: 'bg-dot-attention',
  waiting: 'bg-attention',
  completed: 'bg-settled',
  failed: 'bg-refused',
  cancelled: 'bg-ink-faint',
} as const;

/** Workflow runs that started from this record. */
function Runs({ record }: { record: RecordJson }): ReactElement {
  const { id: ws, settings } = useWorkspace();
  const runs = useRead<
    {
      id: string;
      workflow: string;
      name?: string;
      status: keyof typeof RUN_TONE;
      startedAt: string;
      trigger: { record?: { id?: unknown } | null };
    }[]
  >('workflows.runs', { limit: 200 });
  const mine = (runs.data ?? []).filter((r) => r.trigger.record?.id === record.id).slice(0, 10);
  const when = (at: string): string => formatMoment(at, settings.timeZone, 'recent');
  return (
    <BlockFrame
      title={BLOCK_LABEL.runs}
      action={
        <Link to={`/w/${ws}/workflows/runs`} className="text-sm text-thread hover:underline">
          All runs
        </Link>
      }
    >
      {runs.isLoading ? (
        <Loading label="Loading workflow runs">
          <RunsLoading />
        </Loading>
      ) : mine.length === 0 ? (
        <p className="text-sm text-ink-muted">No workflow has run on this record.</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {mine.map((r) => (
            <li key={r.id} className="flex items-center gap-2.5">
              <span aria-hidden className={cn('size-2 rounded-full', RUN_TONE[r.status])} />
              <span className="flex-1 truncate text-ink">{r.name ?? r.workflow}</span>
              <span className="text-xs text-ink-muted">{r.status}</span>
              <span className="ew-figures text-xs text-ink-faint">{when(r.startedAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </BlockFrame>
  );
}
