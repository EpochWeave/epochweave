import {
  Button,
  Checkbox,
  FormField,
  Input,
  OptionSelect,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Textarea,
} from '@ew/ui/components';
import { MAX_FORMULA, MAX_SUMS, type Calculation, type LinkedSum } from '@ew/shared/contracts';
import { X } from 'lucide-react';
import { useMemo, useRef, useState, type ReactElement } from 'react';
import { useApply } from '../../app/apply';
import { useSettled } from '../../app/settled';
import { ErrorNote } from '../../app/ui';
import { useRead, useWorkspace } from '../../app/workspace';
import {
  amountChoices,
  calculationOf,
  fieldChoices,
  FORMULA_HELP,
  freeKey,
  linkedChoices,
  saveCalculation,
  stageChoices,
  sumLabel,
  sumName,
  type CalculationProgress,
  type TriedCalculation,
} from '../../domain/calculations';
import { removeComponent } from '../../domain/changes';
import type { FieldInfo } from '../../domain/metadata';
import { countOf } from '../../domain/sample-data';
import { displayValue, type RecordJson } from '../../domain/values';
import { recordTitle } from '../records';
import { Part, Ticks } from './parts';

/** Make or change a calculated field: its formula, checked and tried on a record while it is written. */
export function CalculationEditor({
  object,
  field,
  onClose,
  onSettings,
}: {
  object: string;
  field: FieldInfo | undefined;
  onClose: () => void;
  /** Open what any field has: its description, whether it is hidden. */
  onSettings: (field: FieldInfo) => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const { run, error, busy, confirm } = useApply();
  const saved = field && calculationOf(meta, field);
  const [label, setLabel] = useState(field?.props.label ?? '');
  const [draft, setDraft] = useState<Omit<Calculation, 'field'>>(
    () => saved?.calculation ?? { formula: '', sums: {}, empty: 'blank', round: true },
  );
  const [record, setRecord] = useState<string>();
  const box = useRef<HTMLTextAreaElement>(null);
  const one = meta.object(object)?.props.labelSingular.toLowerCase() ?? 'record';
  const records = useRead<{ records: RecordJson[] }>('records.list', { object, limit: 50 });
  const list = records.data?.records ?? [];
  const id = record ?? list[0]?.id;
  const key = field?.props.key ?? freeKey(meta, object, label);
  const input = useMemo(
    () => ({ object, label: label.trim() || 'Result', calculation: { ...draft, field: key }, ...(id !== undefined ? { id } : {}) }),
    [object, label, draft, key, id],
  );
  const settled = useSettled(input);
  const written = draft.formula.trim() !== '';
  const tried = useRead<TriedCalculation>('calculations.try', settled, {
    enabled: settled.calculation.formula.trim() !== '',
    keepPrevious: true,
  });
  const checked = written ? tried.data : undefined;
  const current = settled === input && !tried.isPlaceholderData && !tried.isFetching;
  const ready = current && checked?.model !== undefined && label.trim() !== '';

  const insert = (text: string): void => {
    const at = box.current?.selectionStart ?? draft.formula.length;
    const to = box.current?.selectionEnd ?? at;
    replace(at, to, text);
  };
  const replace = (from: number, to: number, text: string): void => {
    setDraft((d) => ({ ...d, formula: `${d.formula.slice(0, from)}${text}${d.formula.slice(to)}` }));
    // Inside the brackets of a function, else behind what was inserted.
    const open = text.indexOf('(');
    const caret = from + (open >= 0 ? open + 1 : text.length);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(caret, caret);
    });
  };
  const save = (): void => {
    if (checked)
      run(
        field ? `Change calculation ${label.trim()}` : `Add calculated field ${label.trim()}`,
        saveCalculation(checked, label.trim()),
        onClose,
      );
  };
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b border-hairline px-6 py-4">
          <SheetTitle>{field ? `Calculated field: ${field.props.label}` : 'New calculated field'}</SheetTitle>
          <SheetDescription>Worked out whenever a {one}, or a record it adds up, is saved. Nobody types into it.</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 py-5">
          <FormField label="Label">
            {(p) => (
              <Input
                {...p}
                maxLength={120}
                value={label}
                onChange={(e) => {
                  setLabel(e.target.value);
                }}
              />
            )}
          </FormField>
          <LinkedSums
            object={object}
            sums={draft.sums}
            onAdd={(name, sum) => {
              setDraft((d) => ({ ...d, sums: { ...d.sums, [name]: sum } }));
              insert(name);
            }}
            onInsert={insert}
            onRemove={(name) => {
              setDraft((d) => ({ ...d, sums: Object.fromEntries(Object.entries(d.sums).filter(([n]) => n !== name)) }));
            }}
          />
          <div className="flex flex-col gap-2">
            <FormField label="Formula" hint="Fields by name, numbers, + - * / and brackets.">
              {(p) => (
                <Textarea
                  {...p}
                  ref={box}
                  className="font-mono text-sm"
                  spellCheck={false}
                  maxLength={MAX_FORMULA}
                  value={draft.formula}
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, formula: e.target.value }));
                  }}
                />
              )}
            </FormField>
            <div className="flex flex-wrap gap-2">
              <Insert what="field" choices={fieldChoices(meta, object, key)} onInsert={insert} />
              <Insert what="function" choices={FORMULA_HELP} onInsert={insert} />
            </div>
            <div role="status" className="flex flex-col gap-1 text-sm">
              {(checked?.problems ?? []).map((x) => (
                <p key={`${String(x.start)}${x.message}`} className="flex flex-wrap items-center gap-2 text-refused">
                  {x.message}
                  {x.instead !== undefined && x.start !== undefined && x.end !== undefined && current ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        replace(x.start ?? 0, x.end ?? 0, x.instead ?? '');
                      }}
                    >
                      Use {x.instead}
                    </Button>
                  ) : null}
                </p>
              ))}
            </div>
            {tried.error && written ? <ErrorNote error={tried.error} /> : null}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="When a field it uses is empty">
              {(p) => (
                <OptionSelect
                  {...p}
                  value={draft.empty}
                  options={[
                    { value: 'blank', label: 'Leave the result empty' },
                    { value: 'zero', label: 'Count it as 0' },
                  ]}
                  onValueChange={(v) => {
                    setDraft((d) => ({ ...d, empty: v === 'zero' ? 'zero' : 'blank' }));
                  }}
                />
              )}
            </FormField>
            <label className="inline-flex items-center gap-2 self-end pb-2 text-sm">
              <Checkbox
                checked={draft.round}
                onCheckedChange={(v) => {
                  setDraft((d) => ({ ...d, round: v === true }));
                }}
              />
              Round to two decimals
            </label>
          </div>
          <Part title="Try it">
            {id === undefined ? (
              <p className="text-sm text-ink-muted">Add a {one} first to see a result here.</p>
            ) : (
              <>
                <div className="w-64">
                  <OptionSelect
                    aria-label="Record to try it on"
                    value={id}
                    options={list.map((r) => ({ value: r.id, label: recordTitle(meta, r) }))}
                    onValueChange={setRecord}
                  />
                </div>
                <Example tried={checked} sums={draft.sums} object={object} />
              </>
            )}
          </Part>
          {error ? <ErrorNote error={error} /> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-hairline px-6 py-3.5">
          {field && saved ? (
            <>
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() => {
                  run(`Delete field ${field.props.label}`, [removeComponent(meta, saved.model), removeComponent(meta, field)], onClose);
                }}
              >
                Delete field
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  onSettings(field);
                }}
              >
                Other settings
              </Button>
            </>
          ) : null}
          <span className="flex-1" />
          <Button disabled={busy || !ready} onClick={save}>
            {field ? 'Save calculation' : 'Add field'}
          </Button>
        </div>
        {confirm}
      </SheetContent>
    </Sheet>
  );
}

const Insert = ({
  what,
  choices,
  onInsert,
}: {
  what: string;
  choices: readonly { value: string; label: string }[];
  onInsert: (text: string) => void;
}): ReactElement => (
  <div className="w-44">
    <OptionSelect
      aria-label={`Insert a ${what}`}
      placeholder={`Insert a ${what}`}
      // Nothing stays chosen, so the same one can be inserted again.
      value=""
      options={choices}
      onValueChange={onInsert}
    />
  </div>
);

/** The result for the chosen record, and the values it came from. */
function Example({
  tried,
  sums,
  object,
}: {
  tried: TriedCalculation | undefined;
  sums: Calculation['sums'];
  object: string;
}): ReactElement | null {
  const { meta, settings } = useWorkspace();
  const example = tried?.example;
  if (!example) return null;
  if (example.problem !== undefined) return <p className="text-sm text-refused">{example.problem}</p>;
  const shown = (f: FieldInfo['props'] | undefined, v: unknown): string =>
    (f ? displayValue({ ...f, type: f.type === 'integer' ? 'decimal' : f.type }, v, { timeZone: settings.timeZone }) : '') || 'empty';
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
      {Object.entries(example.used ?? {}).map(([name, v]) => {
        const sum = sums[name];
        const f = sum ? (meta.field(sum.object, sum.field ?? '')?.props ?? COUNT) : meta.field(object, name)?.props;
        return (
          <div key={name} className="contents">
            <dt className="text-ink-muted">{sum ? sumLabel(meta, sum) : (f?.label ?? name)}</dt>
            <dd className="text-right tabular-nums">{shown(f, v)}</dd>
          </div>
        );
      })}
      <div className="contents font-medium">
        <dt>Result</dt>
        <dd className="text-right tabular-nums">{shown(tried.field, example.result)}</dd>
      </div>
    </dl>
  );
}
const COUNT: FieldInfo['props'] = { object: '', key: '', label: '', type: 'decimal' };

/** Sums and counts of the records that link to this one, to use in the formula. */
function LinkedSums({
  object,
  sums,
  onAdd,
  onInsert,
  onRemove,
}: {
  object: string;
  sums: Calculation['sums'];
  onAdd: (name: string, sum: LinkedSum) => void;
  onInsert: (name: string) => void;
  onRemove: (name: string) => void;
}): ReactElement | null {
  const { meta } = useWorkspace();
  const [adding, setAdding] = useState(false);
  const links = linkedChoices(meta, object);
  if (links.length === 0) return null;
  const names = Object.keys(sums);
  return (
    <Part title="From linked records" hint="Add up an amount of the records that link here, or count them.">
      {Object.entries(sums).map(([name, s]) => (
        <div key={name} className="flex items-center gap-2 text-sm">
          <span className="flex-1">
            {sumLabel(meta, s)} <span className="font-mono text-ink-muted">{name}</span>
          </span>
          <Button
            variant="outline"
            size="sm"
            aria-label={`Insert ${name}`}
            onClick={() => {
              onInsert(name);
            }}
          >
            Insert
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Remove ${name}`}
            onClick={() => {
              onRemove(name);
            }}
          >
            <X aria-hidden />
          </Button>
        </div>
      ))}
      {adding ? (
        <NewSum
          object={object}
          onCancel={() => {
            setAdding(false);
          }}
          onAdd={(s) => {
            setAdding(false);
            onAdd(sumName(meta, object, s, names), s);
          }}
        />
      ) : names.length < MAX_SUMS ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => {
            setAdding(true);
          }}
        >
          Add a sum or count
        </Button>
      ) : null}
    </Part>
  );
}

function NewSum({ object, onAdd, onCancel }: { object: string; onAdd: (s: LinkedSum) => void; onCancel: () => void }): ReactElement {
  const { meta } = useWorkspace();
  const links = linkedChoices(meta, object);
  const [link, setLink] = useState(links[0]?.value);
  const [what, setWhat] = useState<string>();
  const [stages, setStages] = useState<string[]>([]);
  const from = links.find((l) => l.value === link);
  const amounts = from ? amountChoices(meta, from.object) : [];
  const flow = from && stageChoices(meta, from.object);
  // The amount most likely wanted is the total, which comes last.
  const chosen = what ?? amounts.at(-1)?.value ?? HOW_MANY;
  return (
    <div className="flex flex-col gap-3 rounded-md border border-hairline p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Records">
          {(p) => (
            <OptionSelect
              {...p}
              value={link}
              options={links}
              onValueChange={(v) => {
                setLink(v);
                setWhat(undefined);
                setStages([]);
              }}
            />
          )}
        </FormField>
        <FormField label="What of them">
          {(p) => (
            <OptionSelect
              {...p}
              value={chosen}
              options={[...amounts.map((a) => ({ ...a, label: `${a.label}, added up` })), { value: HOW_MANY, label: 'How many there are' }]}
              onValueChange={setWhat}
            />
          )}
        </FormField>
      </div>
      {flow ? (
        <Part title="Only in these stages" hint="Tick none to use them all.">
          <Ticks choices={flow.stages} chosen={stages} onChange={setStages} />
        </Part>
      ) : null}
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={!from}
          onClick={() => {
            if (!from) return;
            onAdd({
              object: from.object,
              via: from.via,
              ...(chosen === HOW_MANY ? { measure: 'count' } : { measure: 'sum', field: chosen }),
              ...(flow && stages.length > 0 ? { only: { field: flow.field, values: stages } } : {}),
            });
          }}
        >
          Add to the formula
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
const HOW_MANY = '#count';

/** After a calculation was added or changed: how far the existing records are, and what could not be worked out. */
export function RecalculationNote({ object }: { object: string }): ReactElement | null {
  const { meta } = useWorkspace();
  const { data } = useRead<{ objects: CalculationProgress[] }>(
    'calculations.status',
    {},
    { every: (d) => (d?.objects.some((o) => o.running) ? 1_000 : false) },
  );
  const at = data?.objects.find((o) => o.object === object);
  if (!at || (!at.running && at.error === null)) return null;
  const { labelSingular = 'record', labelPlural = 'records' } = meta.object(object)?.props ?? {};
  const [one, many] = [labelSingular.toLowerCase(), labelPlural.toLowerCase()];
  return (
    <div role="status" className="flex flex-col gap-1 text-sm">
      {at.running ? (
        <>
          <p>
            {at.total === null
              ? `Working out the existing ${many}…`
              : `Working out the existing ${many}: ${at.done.toLocaleString('en')} of ${at.total.toLocaleString('en')}`}
          </p>
          <div
            role="progressbar"
            aria-label="Progress"
            aria-valuemin={0}
            aria-valuemax={at.total ?? undefined}
            aria-valuenow={at.done}
            className="h-1.5 w-64 overflow-hidden rounded-full bg-hairline"
          >
            <div className="h-full bg-ink" style={{ width: `${String(at.total ? Math.min(100, (at.done / at.total) * 100) : 0)}%` }} />
          </div>
        </>
      ) : null}
      {at.error !== null ? (
        <p className="text-refused">
          {at.failed > 0 ? `${countOf(at.failed, one, many)} could not be worked out and kept the old value: ` : ''}
          {at.error}
        </p>
      ) : null}
    </div>
  );
}
