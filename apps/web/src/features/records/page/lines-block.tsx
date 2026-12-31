import { Link } from 'react-router';
import { type FieldInfo, filledByPlatform, NUMERIC } from '../../../shared/metadata/metadata';
import { useRead, useWorkspace, useWrite } from '../../../shared/workspace/workspace';
import { Button, cn } from '@ew/ui/components';
import { FieldInput } from '../fields/field-input';
import { Check, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import { displayValue, type Draft, fromDraft, type RecordJson, toDraft } from '../../../shared/format/values';
import { describeError } from '../../../shared/api/client';
import { lineColumns, linesObject } from './block-columns';
import { BlockFrame } from './block-frame';
import { useRecordRights, useRightsFor } from './use-record';
import { RowsLoading } from '../fields/value-loading';
import { useFreeNote } from './free-note';
import { type ReactElement, useState } from 'react';
import { todayIn } from '../../../shared/format/periods';
import { useRelationTitles } from '../views/relation-titles';
import { recordTitle } from '../../../shared/metadata/record-title';
import { ImportSheet } from '../views/import-sheet';
import { type LayoutElement, startingValue } from '@ew/shared/contracts';
import type { Page } from './blocks';

/** A document's lines, editable in place: click a line to change it, add a line at the end. */
export function LinesBlock({ element, record }: { element: LayoutElement; record: RecordJson }): ReactElement | null {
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

export function LinesTable({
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
