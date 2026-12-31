import { FileSpreadsheet } from 'lucide-react';
import {
  Button,
  Input,
  OptionSelect,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  useToast,
  cn,
} from '@ew/ui/components';
import { useId, useMemo, useState, type ReactElement } from 'react';
import { ErrorNote } from '../../../shared/ui/page';
import { useWorkspace, useWrite } from '../../../shared/workspace/workspace';
import { looseName } from '../../../shared/format/csv';
import { readSheet } from '../../../shared/format/spreadsheet';
import { displayValue } from '../../../shared/format/values';
import { useRelationTitles } from './relation-titles';

interface Result {
  readonly ok: boolean;
  readonly rows: number;
  readonly created?: number;
  readonly updated?: number;
  readonly unchanged?: number;
  readonly skipped?: number;
  /** Some of the values that change, when records are updated. */
  readonly changes?: readonly {
    readonly row: number;
    readonly title: string;
    readonly field: string;
    readonly from: unknown;
    readonly to: unknown;
  }[];
  readonly errors: readonly { readonly row: number; readonly message: string }[];
}
type DateFormat = 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY';
const SKIP = '__skip';
/** What happens with rows of records that are already there. */
type Mode = 'add' | 'both' | 'update';
/** Field types a row can name its record by; the server decides the same. */
const NAMES: ReadonlySet<string> = new Set(['text', 'email', 'phone', 'url', 'integer']);

/**
 * Import records from an Excel or CSV file: each column goes to a field (matched by name, and changeable),
 * rows are checked by the object's own rules before anything is saved, then all are saved or none. Rows
 * can also change records that are there, found by one of the columns; what changes is shown first.
 * `fixed` gives every row the same values (the statement the lines belong to).
 */
export function ImportSheet({
  object,
  fixed,
  open,
  onOpenChange,
}: {
  object: string;
  fixed?: Readonly<Record<string, unknown>>;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}): ReactElement {
  const { meta, settings, access } = useWorkspace();
  const toast = useToast();
  const fileId = useId();
  const o = meta.object(object);
  const plural = o?.props.labelPlural.toLowerCase() ?? 'records';
  const [table, setTable] = useState<string[][]>();
  const [name, setName] = useState('');
  const [mapping, setMapping] = useState<string[]>([]);
  const [dateFormat, setDateFormat] = useState<DateFormat>('DD/MM/YYYY');
  const [currency, setCurrency] = useState(settings.locale.baseCurrency);
  const [result, setResult] = useState<Result>();
  const [mode, setMode] = useState<Mode>(access.canCreate.includes(object) ? 'add' : 'update');
  const [chosenKey, setChosenKey] = useState<string>();
  const [unread, setUnread] = useState<unknown>();
  const [over, setOver] = useState(false);
  const run = useWrite<Record<string, unknown>, Result>('records.import');

  // Fields people can fill: not calculated, numbered, moved by stages, or given by `fixed`.
  const calculated = meta.calculatedFields(object);
  const fields = meta.fields(object).filter(
    (f) =>
      !['status', 'json', 'file', 'image'].includes(f.props.type) &&
      f.props.hidden !== true &&
      f.props.readOnly !== true &&
      // A number the platform gives says which record a row is about, but is not typed in.
      (f.props.sequence === undefined || mode !== 'add') &&
      !calculated.has(f.props.key) &&
      !(fixed !== undefined && f.props.key in fixed),
  );
  const head = table?.[0] ?? [];
  const body = useMemo(() => table?.slice(1) ?? [], [table]);
  const mapped = mapping.map((k) => fields.find((f) => f.props.key === k)).filter((f) => f !== undefined);
  const names = mapped.filter((f) => NAMES.has(f.props.type));
  const key =
    names.find((f) => f.props.key === chosenKey) ??
    names.find((f) => f.props.unique === true || f.props.sequence !== undefined) ??
    names[0];
  const needsDate = mapped.some((f) => f.props.type === 'date');
  const needsCurrency = mapped.some((f) => f.props.type === 'money' && f.props.currency === undefined);

  const load = async (file: File | undefined): Promise<void> => {
    setResult(undefined);
    setUnread(undefined);
    if (!file) return;
    let rows: string[][];
    try {
      rows = await readSheet(file);
    } catch (e) {
      setTable(undefined);
      setUnread(e);
      return;
    }
    setName(file.name);
    setTable(rows);
    // Each column goes to the field whose label or key matches its heading, if any.
    setMapping(
      (rows[0] ?? []).map(
        (h) => fields.find((f) => looseName(f.props.label) === looseName(h) || looseName(f.props.key) === looseName(h))?.props.key ?? SKIP,
      ),
    );
  };
  const rows = (): Record<string, string>[] =>
    body.map((cells) => {
      const out: Record<string, string> = {};
      mapping.forEach((k, i) => {
        if (k !== SKIP) out[k] = cells[i] ?? '';
      });
      return out;
    });
  const send = (check: boolean): void => {
    run.mutate(
      {
        object,
        rows: rows(),
        ...(fixed !== undefined ? { values: fixed } : {}),
        ...(needsDate ? { dateFormat } : {}),
        ...(needsCurrency ? { currency } : {}),
        ...(mode !== 'add' && key ? { match: { field: key.props.key, others: mode === 'both' ? 'create' : 'refuse' } } : {}),
        ...(check ? { check: true } : {}),
      },
      {
        onSuccess: (r) => {
          setResult(r);
          if (!check && r.ok) {
            toast({ tone: 'settled', message: mode === 'add' ? `${String(r.created ?? 0)} ${plural} imported` : counts(r) });
            onOpenChange(false);
            setTable(undefined);
          }
        },
      },
    );
  };

  const counts = (r: Result): string =>
    [
      `${(r.updated ?? 0).toLocaleString()} changed`,
      ...(mode === 'both' ? [`${(r.created ?? 0).toLocaleString()} added`] : []),
      `${(r.unchanged ?? 0).toLocaleString()} already the same`,
    ].join(', ');
  const changes = result?.changes ?? [];
  const relationTitle = useRelationTitles(
    fields.filter((f) => f.props.type === 'relation' || f.props.type === 'person'),
    changes.flatMap((c) => [{ [c.field]: c.from }, { [c.field]: c.to }]),
  );
  const shown = (field: string, v: unknown): string => {
    const f = fields.find((x) => x.props.key === field);
    return f ? displayValue(f.props, v, { timeZone: settings.timeZone, relationTitle }) || 'Empty' : '';
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[560px]">
        <SheetHeader className="border-b border-line px-5 py-4">
          <SheetTitle>Import {plural}</SheetTitle>
          <SheetDescription>
            From an Excel or CSV file, one {o?.props.labelSingular.toLowerCase() ?? 'record'} per row. Every row is checked first; then all
            are saved, or none.
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
          <label
            htmlFor={fileId}
            className={cn(
              'relative flex flex-col items-center gap-1 rounded-xl border border-dashed px-5 text-center text-sm transition-colors focus-within:border-thread hover:bg-sunken',
              table ? 'py-4' : 'py-10',
              over ? 'border-thread bg-thread-soft' : 'border-rule-strong',
            )}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => {
              setOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              void load(e.dataTransfer.files[0]);
            }}
          >
            {table ? null : <FileSpreadsheet aria-hidden className="mb-2 size-7 text-ink-muted" strokeWidth={1.5} />}
            <span className="font-medium text-ink">{table ? name : 'Excel or CSV file'}</span>
            <span className="text-ink-muted">{table ? 'Choose another file' : 'Drop it here, or choose it from this device'}</span>
            <input
              id={fileId}
              type="file"
              aria-label="Excel or CSV file"
              accept=".xlsx,.csv,text/csv"
              className="absolute inset-0 cursor-pointer opacity-0"
              onChange={(e) => {
                void load(e.target.files?.[0]);
              }}
            />
          </label>
          {table ? null : (
            <p className="text-sm text-ink-muted">
              The first row holds the headings. Each column goes to the field with the same name, and you can change that before anything is
              saved.
            </p>
          )}
          {unread !== undefined ? <ErrorNote error={unread} /> : null}
          {table ? (
            <>
              <p className="text-sm text-ink-muted">
                {body.length} {body.length === 1 ? 'row' : 'rows'} under the headings.
              </p>
              <table aria-label="Columns" className="w-full table-fixed text-sm">
                <thead>
                  <tr className="text-left text-ink-muted">
                    <th className="pb-2 font-normal">Column in the file</th>
                    <th className="pb-2 font-normal">Goes to</th>
                  </tr>
                </thead>
                <tbody>
                  {head.map((h, i) => (
                    <tr key={`${h}:${String(i)}`} className="border-t border-hairline">
                      <td className="py-2 pr-3">
                        <span className="font-medium text-ink">{h || `Column ${String(i + 1)}`}</span>
                        <span className="block truncate text-ink-muted">{body[0]?.[i] ?? ''}</span>
                      </td>
                      <td className="py-2">
                        <OptionSelect
                          aria-label={`Field for ${h || `column ${String(i + 1)}`}`}
                          value={mapping[i] ?? SKIP}
                          onValueChange={(v) => {
                            setResult(undefined);
                            setMapping((m) => m.map((x, j) => (j === i ? v : x === v && v !== SKIP ? SKIP : x)));
                          }}
                          options={[
                            { value: SKIP, label: 'Leave out' },
                            ...fields.map((f) => ({ value: f.props.key, label: f.props.label })),
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex flex-col gap-3">
                <label className="flex flex-col gap-1.5 text-sm text-ink-muted">
                  Records that are already here
                  <OptionSelect
                    aria-label="Records that are already here"
                    value={mode}
                    onValueChange={(v) => {
                      setResult(undefined);
                      setMode(v as Mode);
                    }}
                    options={[
                      ...(access.canCreate.includes(object) ? [{ value: 'add', label: 'Add every row as a new record' }] : []),
                      ...(access.canCreate.includes(object)
                        ? [{ value: 'both', label: 'Change those that are here, add the others' }]
                        : []),
                      { value: 'update', label: 'Only change records that are here' },
                    ]}
                  />
                </label>
                {mode === 'add' ? null : key ? (
                  <label className="flex flex-col gap-1.5 text-sm text-ink-muted">
                    Find each record by
                    <OptionSelect
                      aria-label="Find each record by"
                      value={key.props.key}
                      onValueChange={(v) => {
                        setResult(undefined);
                        setChosenKey(v);
                      }}
                      options={names.map((f) => ({ value: f.props.key, label: f.props.label }))}
                    />
                    <span>Empty cells leave a record as it is.</span>
                  </label>
                ) : (
                  <p className="text-sm text-refused">Map a column that says which record each row is about, such as a name or a code.</p>
                )}
              </div>
              {needsDate || needsCurrency ? (
                <div className="flex flex-wrap gap-4">
                  {needsDate ? (
                    <label className="flex flex-col gap-1.5 text-sm text-ink-muted">
                      Dates are written
                      <OptionSelect
                        aria-label="Dates are written"
                        value={dateFormat}
                        onValueChange={(v) => {
                          setResult(undefined);
                          setDateFormat(v as DateFormat);
                        }}
                        options={[
                          { value: 'DD/MM/YYYY', label: 'Day first (31/12/2026)' },
                          { value: 'MM/DD/YYYY', label: 'Month first (12/31/2026)' },
                          { value: 'YYYY-MM-DD', label: 'Year first (2026-12-31)' },
                        ]}
                        className="w-56"
                      />
                    </label>
                  ) : null}
                  {needsCurrency ? (
                    <label className="flex flex-col gap-1.5 text-sm text-ink-muted">
                      Amounts are in
                      <Input
                        aria-label="Amounts are in"
                        value={currency}
                        maxLength={3}
                        onChange={(e) => {
                          setResult(undefined);
                          setCurrency(e.target.value.toUpperCase());
                        }}
                        className="w-24 uppercase"
                      />
                    </label>
                  ) : null}
                </div>
              ) : null}
              {changes.length > 0 ? (
                <table aria-label="What changes" className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-ink-muted">
                      <th className="pb-2 font-normal">What changes</th>
                      <th className="pb-2 font-normal">Now</th>
                      <th className="pb-2 font-normal">Will be</th>
                    </tr>
                  </thead>
                  <tbody>
                    {changes.map((c) => (
                      <tr key={`${String(c.row)}:${c.field}`} className="border-t border-hairline align-top">
                        <td className="py-2 pr-3">
                          <span className="font-medium text-ink">{c.title === '' ? `Row ${String(c.row + 1)}` : c.title}</span>
                          <span className="block text-ink-muted">{fields.find((f) => f.props.key === c.field)?.props.label}</span>
                        </td>
                        <td className="py-2 pr-3 text-ink-muted">{shown(c.field, c.from)}</td>
                        <td className="py-2 font-medium">{shown(c.field, c.to)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              {run.error ? <ErrorNote error={run.error} /> : null}
              {result ? (
                result.ok ? (
                  <p role="status" className="rounded-control bg-settled-soft px-3 py-2 text-sm text-settled">
                    {mode === 'add' ? `All ${String(result.rows)} rows are ready to import.` : `Ready: ${counts(result)}.`}
                  </p>
                ) : (
                  <div role="alert" className="flex flex-col gap-1 rounded-control bg-refused-soft px-3 py-2 text-sm text-refused">
                    <p className="font-medium">Nothing was imported. Fix these rows in the file, or map the columns differently:</p>
                    <ul className="flex flex-col gap-0.5">
                      {result.errors.map((e) => (
                        <li key={e.row}>
                          Row {e.row + 1}: {e.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )
              ) : null}
            </>
          ) : null}
        </div>
        {table ? (
          <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
            <Button
              variant="outline"
              disabled={run.isPending || mapped.length === 0 || body.length === 0 || (mode !== 'add' && !key)}
              onClick={() => {
                send(true);
              }}
            >
              Check rows
            </Button>
            <Button
              disabled={
                run.isPending ||
                mapped.length === 0 ||
                body.length === 0 ||
                result?.ok === false ||
                (mode !== 'add' && (!key || result === undefined))
              }
              onClick={() => {
                send(false);
              }}
            >
              Import {body.length} {body.length === 1 ? 'row' : 'rows'}
            </Button>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
