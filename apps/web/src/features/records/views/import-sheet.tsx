import { Button, Input, OptionSelect, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, useToast } from '@ew/ui/components';
import { useId, useMemo, useState, type ReactElement } from 'react';
import { ErrorNote } from '../../../shared/ui/page';
import { useWorkspace, useWrite } from '../../../shared/workspace/workspace';
import { looseName, parseCsv } from '../../../shared/format/csv';

interface Result {
  readonly ok: boolean;
  readonly rows: number;
  readonly created?: number;
  readonly errors: readonly { readonly row: number; readonly message: string }[];
}
type DateFormat = 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY';
const SKIP = '__skip';

/**
 * Import records from a CSV file: each column goes to a field (matched by name, and changeable),
 * rows are checked by the object's own rules before anything is saved, then all are saved or none.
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
  const { meta } = useWorkspace();
  const toast = useToast();
  const fileId = useId();
  const o = meta.object(object);
  const plural = o?.props.labelPlural.toLowerCase() ?? 'records';
  const [table, setTable] = useState<string[][]>();
  const [name, setName] = useState('');
  const [mapping, setMapping] = useState<string[]>([]);
  const [dateFormat, setDateFormat] = useState<DateFormat>('DD/MM/YYYY');
  const [currency, setCurrency] = useState('KES');
  const [result, setResult] = useState<Result>();
  const run = useWrite<Record<string, unknown>, Result>('records.import');

  // Fields people can fill: not calculated, numbered, moved by stages, or given by `fixed`.
  const calculated = meta.calculatedFields(object);
  const fields = meta
    .fields(object)
    .filter(
      (f) =>
        !['status', 'json', 'file', 'image'].includes(f.props.type) &&
        f.props.hidden !== true &&
        f.props.readOnly !== true &&
        f.props.sequence === undefined &&
        !calculated.has(f.props.key) &&
        !(fixed !== undefined && f.props.key in fixed),
    );
  const head = table?.[0] ?? [];
  const body = useMemo(() => table?.slice(1) ?? [], [table]);
  const mapped = mapping.map((k) => fields.find((f) => f.props.key === k)).filter((f) => f !== undefined);
  const needsDate = mapped.some((f) => f.props.type === 'date');
  const needsCurrency = mapped.some((f) => f.props.type === 'money' && f.props.currency === undefined);

  const load = async (file: File | undefined): Promise<void> => {
    setResult(undefined);
    if (!file) return;
    const rows = parseCsv(await file.text());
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
        ...(check ? { check: true } : {}),
      },
      {
        onSuccess: (r) => {
          setResult(r);
          if (!check && r.ok) {
            toast({ tone: 'settled', message: `${String(r.created ?? 0)} ${plural} imported` });
            onOpenChange(false);
            setTable(undefined);
          }
        },
      },
    );
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[560px]">
        <SheetHeader className="border-b border-line px-5 py-4">
          <SheetTitle>Import {plural}</SheetTitle>
          <SheetDescription>
            From a CSV file, one {o?.props.labelSingular.toLowerCase() ?? 'record'} per row. Every row is checked first; then all are saved,
            or none.
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
          <label htmlFor={fileId} className="flex flex-col gap-1.5 text-sm text-ink-muted">
            CSV file
            <Input
              id={fileId}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                void load(e.target.files?.[0]);
              }}
            />
          </label>
          {table ? (
            <>
              <p className="text-sm text-ink-muted">
                {name}: {body.length} {body.length === 1 ? 'row' : 'rows'} under the headings.
              </p>
              <table aria-label="Columns" className="w-full text-sm">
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
              {run.error ? <ErrorNote error={run.error} /> : null}
              {result ? (
                result.ok ? (
                  <p role="status" className="rounded-control bg-settled-soft px-3 py-2 text-sm text-settled">
                    All {result.rows} rows are ready to import.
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
              disabled={run.isPending || mapped.length === 0 || body.length === 0}
              onClick={() => {
                send(true);
              }}
            >
              Check rows
            </Button>
            <Button
              disabled={run.isPending || mapped.length === 0 || body.length === 0 || result?.ok === false}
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
