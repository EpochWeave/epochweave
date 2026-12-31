import {
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FormField,
  Input,
  OptionSelect,
  Textarea,
  cn,
  Loading,
  TextSkeleton,
  skeletonWidth,
  times,
} from '@ew/ui/components';
import { MAX_FORMULA, MAX_SUMS, type Calculation, type LinkedSum, withArticle } from '@ew/shared/contracts';
import { ChevronDown, Plus, X } from 'lucide-react';
import { useMemo, useRef, useState, type ReactElement } from 'react';
import { useApply } from '../../shared/metadata/apply';
import { useSettled } from '../../shared/ui/settled';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import {
  amountChoices,
  calculationOf,
  fieldChoices,
  fieldInFormula,
  FORMULA_HELP,
  freeKey,
  linkedChoices,
  saveCalculation,
  stageChoices,
  sumLabel,
  sumName,
  type CalculationProgress,
  type TriedCalculation,
  wholeChoices,
} from './domain/calculations';
import { removeComponent } from '../../shared/metadata/changes';
import type { FieldInfo, WorkspaceMeta } from '../../shared/metadata/metadata';
import { countOf } from '../../shared/metadata/sample-data';
import { displayValue, type RecordJson } from '../../shared/format/values';
import { Part, Ticks } from './parts';
import { ProofSheet } from './proof-sheet';
import { recordTitle } from '../../shared/metadata/record-title';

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
  const values = list.find((r) => r.id === id)?.values ?? {};
  const answer = <Answer tried={checked} />;
  return (
    <ProofSheet
      title={field ? `Calculated field: ${field.props.label}` : 'New calculated field'}
      description={`Worked out whenever ${withArticle(one)}, or a record it uses, is saved. Nobody types into it.`}
      proofName="Example"
      onClose={onClose}
      proof={
        records.isLoading ? (
          <ExampleLoading />
        ) : id === undefined ? (
          <p className="text-ink-muted">Add {withArticle(one)} to see a result here before you save.</p>
        ) : (
          <>
            <div className="w-full max-w-[520px] sm:w-64">
              <OptionSelect
                aria-label="Record to try it on"
                value={id}
                options={list.map((r) => ({ value: r.id, label: recordTitle(meta, r) }))}
                onValueChange={setRecord}
              />
            </div>
            <Example
              tried={checked}
              label={label.trim() || 'Result'}
              calculation={{ ...draft, field: key }}
              object={object}
              stale={!current}
            />
          </>
        )
      }
      brief={
        id === undefined ? undefined : (
          <p className="flex items-baseline justify-between gap-4">
            <span className="truncate text-ink-muted">{recordTitleOf(meta, list, id)}</span>
            <span className="ew-figures shrink-0 font-semibold text-ink">{answer}</span>
          </p>
        )
      }
      footer={
        <>
          {field && saved ? (
            <>
              <Button
                variant="destructive"
                className="mr-auto"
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
          <Button disabled={busy || !ready} onClick={save}>
            {field ? 'Save calculation' : 'Add field'}
          </Button>
        </>
      }
    >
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
      <div className="flex flex-col gap-2.5">
        <FormField label="Formula">
          {(p) => (
            <Textarea
              {...p}
              ref={box}
              rows={3}
              className="min-h-20 font-mono text-[15px] leading-relaxed"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              placeholder="Tap what to use below, or type"
              maxLength={MAX_FORMULA}
              value={draft.formula}
              onChange={(e) => {
                setDraft((d) => ({ ...d, formula: e.target.value }));
              }}
            />
          )}
        </FormField>
        <div role="status" className="flex flex-col gap-1.5 text-sm empty:hidden">
          {(checked?.problems ?? []).map((x) => (
            <div
              key={`${String(x.start)}${x.message}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-refused-soft px-3 py-2 text-refused"
            >
              <span>{x.message}</span>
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
            </div>
          ))}
        </div>
        {tried.error && written ? <ErrorNote error={tried.error} /> : null}
        <Palette
          object={object}
          result={key}
          values={values}
          sums={draft.sums}
          used={checked?.example?.used ?? {}}
          onInsert={insert}
          onAddSum={(name, sum) => {
            setDraft((d) => ({ ...d, sums: { ...d.sums, [name]: sum } }));
            insert(name);
          }}
          onRemoveSum={(name) => {
            setDraft((d) => ({ ...d, sums: Object.fromEntries(Object.entries(d.sums).filter(([n]) => n !== name)) }));
          }}
        />
      </div>
      <div className="flex flex-col gap-3">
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
        <label className="inline-flex items-center gap-2 text-sm">
          <Checkbox
            checked={draft.round}
            onCheckedChange={(v) => {
              setDraft((d) => ({ ...d, round: v === true }));
            }}
          />
          Round to two decimals
        </label>
      </div>
      {error ? <ErrorNote error={error} /> : null}
      {confirm}
    </ProofSheet>
  );
}

const recordTitleOf = (meta: WorkspaceMeta, list: readonly RecordJson[], id: string): string => {
  const r = list.find((x) => x.id === id);
  return r ? `For ${recordTitle(meta, r)}` : '';
};

/** A value in a calculation as a person reads it. */
function useShown(): (f: FieldInfo['props'] | undefined, v: unknown) => string {
  const { settings } = useWorkspace();
  return (f, v) =>
    (f ? displayValue({ ...f, type: f.type === 'integer' ? 'decimal' : f.type }, v, { timeZone: settings.timeZone }) : '') || 'empty';
}

/** The result alone, for a small screen. */
function Answer({ tried }: { tried: TriedCalculation | undefined }): ReactElement {
  const shown = useShown();
  if (!tried?.example) return <>—</>;
  return <>{tried.example.problem ?? shown(tried.field, tried.example.result)}</>;
}

const OPERATORS: readonly (readonly [string, string, string])[] = [
  ['+', ' + ', 'plus'],
  ['−', ' - ', 'minus'],
  ['×', ' * ', 'times'],
  ['÷', ' / ', 'divided by'],
  ['(', '(', 'opening bracket'],
  [')', ')', 'closing bracket'],
];
const CHIP =
  'touch inline-flex max-w-full pointer-fine:min-h-8 items-center gap-2 rounded-lg border border-rule bg-surface px-2.5 text-left text-sm text-ink transition-colors hover:border-rule-strong hover:bg-sunken focus-visible:outline-2 focus-visible:outline-ring';

/** What a formula can use, each with its value in the example, to put in with a tap. */
function Palette({
  object,
  result,
  values,
  sums,
  used,
  onInsert,
  onAddSum,
  onRemoveSum,
}: {
  object: string;
  result: string;
  values: Readonly<Record<string, unknown>>;
  sums: Calculation['sums'];
  used: Readonly<Record<string, unknown>>;
  onInsert: (text: string) => void;
  onAddSum: (name: string, sum: LinkedSum) => void;
  onRemoveSum: (name: string) => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const shown = useShown();
  const [adding, setAdding] = useState(false);
  const names = Object.keys(sums);
  const whole = wholeChoices(meta, object);
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap gap-1.5">
        {OPERATORS.map(([sign, text, name]) => (
          <button
            key={sign}
            type="button"
            aria-label={`Insert ${name}`}
            className={cn(CHIP, 'w-9 justify-center px-0 font-mono text-base')}
            onClick={() => {
              onInsert(text);
            }}
          >
            {sign}
          </button>
        ))}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={CHIP}>
              Function
              <ChevronDown aria-hidden className="size-3.5 text-ink-muted" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-2rem)]">
            {FORMULA_HELP.map((f) => (
              <DropdownMenuItem
                key={f.value}
                onSelect={() => {
                  onInsert(f.value);
                }}
              >
                {f.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {fieldChoices(meta, object, result).map((c) => (
          <button
            key={c.value}
            type="button"
            title={c.value}
            aria-label={`Insert ${c.label}`}
            className={CHIP}
            onClick={() => {
              onInsert(c.value);
            }}
          >
            <span className="truncate">{c.label}</span>
            <span className="ew-figures max-w-28 truncate text-ink-muted">
              {shown(meta.field(object, c.value)?.props, values[c.value])}
            </span>
          </button>
        ))}
        {whole
          .filter((c) => c.value in used)
          .map((c) => (
            <button
              key={c.value}
              type="button"
              title={c.value}
              aria-label={`Insert ${c.label}`}
              className={cn(CHIP, 'bg-thread-soft')}
              onClick={() => {
                onInsert(c.value);
              }}
            >
              <span className="truncate">{c.label}</span>
              <span className="ew-figures max-w-28 truncate text-ink-muted">
                {shown(fieldInFormula(meta, object, c.value)?.props, used[c.value])}
              </span>
            </button>
          ))}
        {whole.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={cn(CHIP, 'border-dashed border-rule-strong')}>
                <Plus aria-hidden className="size-3.5" />
                Field of the record it is part of
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 w-72 max-w-[calc(100vw-2rem)] overflow-y-auto">
              {whole.map((c) => (
                <DropdownMenuItem
                  key={c.value}
                  onSelect={() => {
                    onInsert(c.value);
                  }}
                >
                  {c.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {Object.entries(sums).map(([name, s]) => (
          <span key={name} className="inline-flex max-w-full">
            <button
              type="button"
              title={name}
              aria-label={`Insert ${name}`}
              className={cn(CHIP, 'rounded-r-none border-r-0 bg-thread-soft')}
              onClick={() => {
                onInsert(name);
              }}
            >
              <span className="truncate">{sumLabel(meta, s)}</span>
              {name in used ? <span className="ew-figures shrink-0 text-ink-muted">{shown(sumField(meta, s), used[name])}</span> : null}
            </button>
            <button
              type="button"
              aria-label={`Remove ${name}`}
              className={cn(CHIP, 'justify-center rounded-l-none bg-thread-soft px-1.5 text-ink-muted')}
              onClick={() => {
                onRemoveSum(name);
              }}
            >
              <X aria-hidden className="size-3.5" />
            </button>
          </span>
        ))}
        {!adding && linkedChoices(meta, object).length > 0 && names.length < MAX_SUMS ? (
          <button
            type="button"
            className={cn(CHIP, 'border-dashed border-rule-strong')}
            onClick={() => {
              setAdding(true);
            }}
          >
            <Plus aria-hidden className="size-3.5" />
            Add a sum or count
          </button>
        ) : null}
      </div>
      {adding ? (
        <NewSum
          object={object}
          onCancel={() => {
            setAdding(false);
          }}
          onAdd={(s) => {
            setAdding(false);
            onAddSum(sumName(meta, object, s, names), s);
          }}
        />
      ) : null}
    </div>
  );
}

const SIGN: Readonly<Record<string, string>> = { '*': '×', '/': '÷', '-': '−' };
/** Names, texts and single signs of a formula, in order. */
const PIECES = /"(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?|[\d.]+|\S/g;

/** The worked example on its way: the values it uses, the formula, and the result. */
function ExampleLoading(): ReactElement {
  return (
    <Loading label="Working it out" className="flex w-full max-w-[520px] flex-col rounded-xl bg-surface shadow-sheet">
      <div className="flex flex-col gap-2 px-5 py-4">
        {times(2).map((n) => (
          <div key={n} className="flex justify-between gap-6">
            <TextSkeleton className={skeletonWidth(n)} />
            <TextSkeleton className="w-16" />
          </div>
        ))}
      </div>
      <div className="border-t border-hairline px-5 py-3">
        <TextSkeleton className="w-48" />
      </div>
      <div className="flex items-baseline justify-between border-t-2 border-ink px-5 py-4">
        <TextSkeleton className="w-20" />
        <div className="text-2xl">
          <TextSkeleton className="w-28" />
        </div>
      </div>
    </Loading>
  );
}

/** The calculation worked out for one record: the formula with its real values in place, then the result. */
function Example({
  tried,
  label,
  calculation,
  object,
  stale,
}: {
  tried: TriedCalculation | undefined;
  label: string;
  calculation: Calculation;
  object: string;
  /** The result is of an earlier formula; the next one is on its way. */
  stale: boolean;
}): ReactElement {
  const { meta } = useWorkspace();
  const shown = useShown();
  const { sums, formula } = calculation;
  const example = tried?.example;
  const used = example?.used ?? {};
  const fieldOf = (name: string): FieldInfo['props'] | undefined => {
    const sum = sums[name];
    return sum ? sumField(meta, sum) : fieldInFormula(meta, object, name)?.props;
  };
  const nameOf = (name: string): string => {
    const sum = sums[name];
    return sum ? sumLabel(meta, sum) : (wholeChoices(meta, object).find((c) => c.value === name)?.label ?? fieldOf(name)?.label ?? name);
  };
  const names = Object.keys(used);
  if (!example && stale && formula.trim() !== '') return <ExampleLoading />;
  if (!example)
    return (
      <p className="max-w-[520px] rounded-xl border border-dashed border-rule-strong px-5 py-6 text-ink-muted">
        Write a formula, and its result for this record shows here.
      </p>
    );
  return (
    <section
      aria-busy={stale}
      className={cn(
        'w-full max-w-[520px] rounded-xl bg-surface shadow-sheet transition-opacity motion-reduce:transition-none',
        stale && 'opacity-60',
      )}
    >
      {names.length > 0 ? (
        <dl className="flex flex-col gap-2 px-5 py-4">
          {names.map((name) => (
            <div key={name} className="flex items-baseline justify-between gap-6">
              <dt className="text-ink-muted">{nameOf(name)}</dt>
              <dd className="ew-figures shrink-0 text-ink">{shown(fieldOf(name), used[name])}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <p className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 border-t border-hairline px-5 py-3 text-ink-muted">
        {(formula.match(PIECES) ?? []).map((piece, i) =>
          piece in used ? (
            <span key={i} className="ew-figures rounded bg-thread-soft px-1 text-ink" title={nameOf(piece)}>
              {shown(fieldOf(piece), used[piece])}
            </span>
          ) : (
            <span key={i}>{SIGN[piece] ?? piece}</span>
          ),
        )}
      </p>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-t-2 border-ink px-5 py-4">
        <span className="font-semibold text-ink">{label}</span>
        {example.problem !== undefined ? (
          <span className="text-refused">{example.problem}</span>
        ) : (
          <output className="ew-figures text-2xl font-semibold tracking-tight text-ink">{shown(tried.field, example.result)}</output>
        )}
      </div>
    </section>
  );
}
const COUNT: FieldInfo['props'] = { object: '', key: '', label: '', type: 'decimal' };
/** The field whose kind a sum has: what it adds up, or a plain number for a count. */
const sumField = (meta: WorkspaceMeta, s: LinkedSum): FieldInfo['props'] => meta.field(s.object, s.field ?? '')?.props ?? COUNT;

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
    <div className="flex flex-col gap-3 rounded-xl border border-hairline bg-sunken p-4">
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
            <div className="h-full bg-primary" style={{ width: `${String(at.total ? Math.min(100, (at.done / at.total) * 100) : 0)}%` }} />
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
