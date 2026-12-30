import { Button, Input, OptionSelect, Textarea, cn } from '@ew/ui/components';
import { COMPARISONS, DATE_WORDS, type Comparison, type FieldProps } from '@ew/shared/contracts';
import { ChevronDown, Plus, X } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { asText, fromDraft, toDraft } from '../../shared/format/values';
import { FieldInput } from '../records';
import { DataPicker, dataName } from './data-picker';
import {
  comparableData,
  comparisonsOf,
  conditionFormula,
  kindOf,
  likeIt,
  missingIn,
  readCondition,
  type Clause,
  type Condition,
} from './domain/conditions';
import type { Variable } from './domain/variables';

/** When something holds, said in sentences; with a formula for what they cannot say. */
export function ConditionEditor({
  label,
  formula,
  variables,
  onChange,
  empty,
}: {
  label: string;
  formula: string;
  variables: readonly Variable[];
  onChange: (formula: string) => void;
  /** What it means when nothing is asked; without it something has to be. */
  empty?: string;
}): ReactElement {
  const read = readCondition(formula, variables);
  const [written, setWritten] = useState(read === undefined);
  const data = variables.filter(comparableData);
  const missing = missingIn(formula, variables);
  const set = (c: Condition): void => {
    onChange(conditionFormula(c, variables));
  };
  const { join, clauses } = read ?? { join: 'all' as const, clauses: [] };
  const setClause = (n: number, next: Clause): void => {
    set({ join, clauses: clauses.map((c, i) => (i === n ? next : c)) });
  };
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        {read === undefined && formula !== '' ? null : (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setWritten(!written);
            }}
          >
            {written ? 'Use sentences' : 'Write a formula'}
          </Button>
        )}
      </div>
      {written || read === undefined ? (
        <>
          <Textarea
            aria-label={`${label}, as a formula`}
            rows={3}
            className="font-mono text-xs"
            value={formula}
            placeholder="AMOUNT(record.total) > 1000"
            onChange={(e) => {
              onChange(e.target.value);
            }}
          />
          {read === undefined && formula !== '' ? (
            <p className="text-xs text-ink-muted">This says more than sentences can, so it stays a formula.</p>
          ) : null}
        </>
      ) : (
        <>
          {clauses.length > 1 ? (
            <OptionSelect
              aria-label={`${label}: how many must hold`}
              value={join}
              options={[
                { value: 'all', label: 'All of these are true' },
                { value: 'any', label: 'At least one is true' },
              ]}
              onValueChange={(v) => {
                set({ join: v === 'any' ? 'any' : 'all', clauses });
              }}
            />
          ) : null}
          {clauses.map((c, n) => (
            <ClauseRow
              key={n}
              n={n + 1}
              clause={c}
              variables={data}
              onChange={(next) => {
                setClause(n, next);
              }}
              onRemove={() => {
                set({ join, clauses: clauses.filter((_, i) => i !== n) });
              }}
            />
          ))}
          {clauses.length === 0 && empty !== undefined ? <p className="text-sm text-ink-muted">{empty}</p> : null}
          <DataPicker
            variables={data}
            onPick={(v) => {
              set({ join, clauses: [...clauses, newClause(v)] });
            }}
            trigger={
              <Button variant="outline" size="sm" className="self-start" disabled={data.length === 0}>
                <Plus aria-hidden />
                Add a condition
              </Button>
            }
          />
          {missing !== undefined && (clauses.length > 0 || empty === undefined) ? (
            <p className="text-xs text-attention">{missing}.</p>
          ) : null}
        </>
      )}
    </div>
  );
}

function newClause(v: Variable): Clause {
  const is = comparisonsOf(v.field)[0] ?? 'filled';
  // A yes or a choice is most often what is asked; for the rest, that there is something.
  const chosen = kindOf(v.field) === 'bool' ? { is: 'is' as const, value: 'true' } : v.field.options ? { is: 'is' as const } : { is };
  return { data: v.path, ...chosen };
}

function ClauseRow({
  n,
  clause: c,
  variables,
  onChange,
  onRemove,
}: {
  n: number;
  clause: Clause;
  variables: readonly Variable[];
  onChange: (c: Clause) => void;
  onRemove: () => void;
}): ReactElement {
  const v = variables.find((x) => x.path === c.data);
  const isDate = v?.field.type === 'date';
  const compared = c.is !== 'filled' && c.is !== 'empty';
  const others = v && compared && kindOf(v.field) !== 'bool' ? likeIt(v, variables) : [];
  const other = c.other === undefined ? undefined : variables.find((x) => x.path === c.other);
  return (
    <fieldset className="flex flex-col gap-2 rounded-lg border border-rule p-2.5">
      <legend className="sr-only">Condition {n}</legend>
      <div className="flex items-center gap-1">
        <DataPicker
          variables={variables}
          onPick={(next) => {
            onChange(newClause(next));
          }}
          trigger={
            <button
              type="button"
              aria-label={`Data of condition ${String(n)}`}
              className="flex h-8 min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-1.5 text-left text-sm font-medium text-ink hover:bg-sunken focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <span className="truncate">{v ? dataName(v) : 'Choose data'}</span>
              <ChevronDown aria-hidden className="size-4 shrink-0 text-ink-muted" />
            </button>
          }
        />
        <Button variant="ghost" size="icon" aria-label={`Remove condition ${String(n)}`} onClick={onRemove}>
          <X aria-hidden />
        </Button>
      </div>
      {v ? (
        <div className={cn('grid gap-2', compared && 'sm:grid-cols-2')}>
          <OptionSelect
            aria-label={`Comparison of condition ${String(n)}`}
            value={c.is}
            options={comparisonsOf(v.field).map((k) => ({ value: k, label: (isDate ? DATE_WORDS[k] : undefined) ?? COMPARISONS[k] }))}
            onValueChange={(k) => {
              const is = k as Comparison;
              onChange(is === 'filled' || is === 'empty' ? { data: c.data, is } : { ...c, is });
            }}
          />
          {compared && other === undefined ? (
            <ClauseValue
              key={v.path}
              label={`Value of condition ${String(n)}`}
              field={v.field}
              value={c.value ?? ''}
              onChange={(value) => {
                onChange({ data: c.data, is: c.is, value });
              }}
            />
          ) : null}
          {other ? (
            <div className="flex h-8 items-center rounded-lg bg-thread-soft pl-2.5 text-sm text-thread">
              <span className="min-w-0 flex-1 truncate">{dataName(other)}</span>
              <button
                type="button"
                aria-label={`Compare condition ${String(n)} with a value`}
                className="grid h-full w-8 place-items-center hover:text-ink"
                onClick={() => {
                  onChange({ data: c.data, is: c.is });
                }}
              >
                <X aria-hidden className="size-3.5" />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {others.length > 0 && other === undefined ? (
        <DataPicker
          variables={others}
          onPick={(x) => {
            onChange({ data: c.data, is: c.is, other: x.path });
          }}
          trigger={
            <Button variant="ghost" size="sm" className="self-start text-ink-muted">
              Compare with other data
            </Button>
          }
        />
      ) : null}
    </fieldset>
  );
}

function ClauseValue({
  label,
  field,
  value,
  onChange,
}: {
  label: string;
  field: FieldProps;
  value: string;
  onChange: (value: string) => void;
}): ReactElement {
  const kind = kindOf(field);
  if (kind === 'bool')
    return (
      <OptionSelect
        aria-label={label}
        value={value === 'false' ? 'false' : 'true'}
        options={[
          { value: 'true', label: 'Yes' },
          { value: 'false', label: 'No' },
        ]}
        onValueChange={onChange}
      />
    );
  if (kind === 'number' || kind === 'money')
    return (
      <Input
        aria-label={label}
        inputMode="decimal"
        className="text-right"
        value={value}
        onChange={(e) => {
          onChange(e.target.value.replace(/,/g, ''));
        }}
      />
    );
  // A day, a choice, a record or a person is picked as it is on a record.
  const { required: _r, fillFrom: _f, ...free } = field;
  return (
    <FieldInput
      field={{ id: `field:${field.object}.${field.key}`, type: 'field', props: free, ownership: {}, definedBy: 'tenant', propSources: {} }}
      value={toDraft(free, value)}
      control={{ id: `${field.key}-value`, 'aria-label': label }}
      onChange={(d) => {
        const next = fromDraft(free, d);
        onChange(next.ok ? asText(next.value) : '');
      }}
    />
  );
}
