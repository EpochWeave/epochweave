import type { FieldProps, WorkflowValue } from '@ew/shared/contracts';
import { Button, Input, OptionSelect, Textarea, Toggle } from '@ew/ui/components';
import { Braces, X } from 'lucide-react';
import { useId, useState, type ReactElement } from 'react';
import { fromDraft, toDraft, type Draft } from '../../shared/format/values';
import { FieldInput } from '../records';
import { DataPicker, dataName } from './data-picker';
import type { Variable } from './domain/variables';
import { kindOf } from './domain/conditions';
import { isFormula, valueFrom, valueText } from './domain/workflows';

/** Kinds of field that hold plain text, which data can be joined into. */
const TEXT: ReadonlySet<FieldProps['type']> = new Set(['text', 'longText', 'email', 'phone', 'url']);
const LEAVE = '#leave';
/** A formula is at most 4,000 characters, so a long list of choices is written by its keys. */
const MOST_OPTIONS = 20;
const TEXT_ONLY = /^"(?:[^"\\]|\\.)*"$/;

/** Whether a piece of data can be the whole value of a field. */
function fits(v: Variable, field: FieldProps): boolean {
  if (field.type === 'relation') return v.object === field.target;
  if (field.type === 'person') return v.field.type === 'person';
  if (field.type === 'multiSelect') return v.field.type === 'multiSelect';
  return kindOf(v.field) !== undefined && (TEXT.has(field.type) || kindOf(v.field) === kindOf(field));
}

/**
 * A value of a step: typed the way its field is (a day, a choice, a record), a piece of data from an
 * earlier step, or a formula over that data. "Insert data" picks the data; "fx" writes the formula.
 */
export function ValueInput({
  label,
  value,
  onChange,
  variables,
  field,
  multiline,
  placeholder,
  formulaOnly,
  raw,
}: {
  label: string;
  value: WorkflowValue | undefined;
  onChange: (v: WorkflowValue | undefined) => void;
  variables: readonly Variable[];
  /** The field it is for: decides what typing it looks like. */
  field?: FieldProps;
  multiline?: boolean;
  placeholder?: string;
  /** The value must be a formula (a record to update, a list to repeat over). */
  formulaOnly?: boolean;
  /** Data goes in as it is, lists too, and not as text: for a service or a model that reads it. */
  raw?: boolean;
}): ReactElement {
  // Data that was picked is shown by its name until someone asks for the formula. A formula that is
  // still empty has no value to tell it by, so what is typed next would be taken for plain text.
  const [written, setWritten] = useState(false);
  const formula = formulaOnly === true || isFormula(value) || (written && valueText(value) === '');
  const text = valueText(value);
  const asText = formulaOnly !== true && raw !== true && (field === undefined || TEXT.has(field.type));
  /** The formula that puts a piece of data here: in a text an amount or a day is written out, a yes is "Yes", and a record is its name. */
  const pathOf = (v: Variable): string => {
    if (!asText || kindOf(v.field) === undefined) return v.path;
    if (v.object !== undefined) return v.named ?? v.path;
    if (kindOf(v.field) === 'bool') return `IF(ISBLANK(${v.path}), "", IF(${v.path}, "Yes", "No"))`;
    const { options } = v.field;
    // A choice is kept by its key; people know it by its label.
    if (options && options.length > 0 && options.length <= MOST_OPTIONS)
      return options.reduceRight(
        (rest, o) => `IF(COALESCE(${v.path}, "") = ${JSON.stringify(o.id)}, ${JSON.stringify(o.label)}, ${rest})`,
        '""',
      );
    return kindOf(v.field) === 'text' ? v.path : `TEXT(${v.path})`;
  };
  const offered =
    formulaOnly === true || raw === true
      ? variables
      : variables
          .filter((v) => (field ? fits(v, field) : kindOf(v.field) !== undefined))
          // An id says nothing to whoever reads the text.
          .filter((v) => !asText || (v.field.type !== 'person' && (v.object === undefined || v.named !== undefined)));
  const picked = formula ? variables.find((v) => v.path === text.trim() || pathOf(v) === text.trim()) : undefined;
  const chip = picked !== undefined && !written ? picked : undefined;
  const typed = field !== undefined && !TEXT.has(field.type);
  const set = (t: string, asFormula = formula): void => {
    if (asFormula && t.trim() === '') setWritten(true);
    onChange(valueFrom(t, asFormula, field === undefined));
  };
  const insert = (path: string): void => {
    // One record, one day, one choice: the pick takes the place of what was there.
    if (formulaOnly === true || typed || text.trim() === '') set(path, true);
    else if (formula) set(`${text} & ${path}`, true);
    // Text becomes a formula that joins the text and the data.
    else set(`${JSON.stringify(text)} & ${path}`, true);
  };
  const clear = (): void => {
    setWritten(false);
    onChange(undefined);
  };
  const box = chip ? (
    <div className="flex h-8 items-center rounded-lg bg-thread-soft pl-2.5 text-sm text-thread">
      <span className="min-w-0 flex-1 truncate" title={dataName(chip)}>
        {dataName(chip)}
      </span>
      {formulaOnly === true ? null : (
        <button type="button" aria-label={`Clear ${label}`} className="grid h-full w-8 place-items-center hover:text-ink" onClick={clear}>
          <X aria-hidden className="size-3.5" />
        </button>
      )}
    </div>
  ) : typed && !formula ? (
    <TypedValue key={field.type} label={label} field={field} value={value} onChange={onChange} />
  ) : multiline === true || field?.type === 'longText' ? (
    <Textarea
      aria-label={label}
      value={text}
      rows={4}
      placeholder={placeholder}
      className={formula ? 'font-mono text-xs' : undefined}
      onChange={(e) => {
        set(e.target.value);
      }}
    />
  ) : (
    <Input
      aria-label={label}
      value={text}
      placeholder={formulaOnly === true ? 'Choose with Insert data' : placeholder}
      className={formula ? 'font-mono text-xs' : undefined}
      onChange={(e) => {
        set(e.target.value);
      }}
    />
  );
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <div className="flex items-center gap-1">
          <Toggle
            size="sm"
            aria-label={`Write ${label} as a formula`}
            pressed={formula && !chip}
            disabled={formulaOnly === true && !picked}
            onPressedChange={(on) => {
              setWritten(on);
              if (picked || formulaOnly === true) return;
              // Only text can go on as it is; a day or a choice starts again.
              if (typed) onChange(undefined);
              else if (on) set(text === '' ? '' : JSON.stringify(text), true);
              else set(TEXT_ONLY.test(text) ? String(JSON.parse(text)) : text, false);
            }}
          >
            <span className="text-xs">fx</span>
          </Toggle>
          <DataPicker
            variables={offered}
            onPick={(v) => {
              setWritten(false);
              insert(pathOf(v));
            }}
            trigger={
              <Button variant="ghost" size="sm" aria-label={`Insert data into ${label}`} disabled={offered.length === 0}>
                <Braces aria-hidden />
                Insert data
              </Button>
            }
          />
        </div>
      </div>
      {box}
    </div>
  );
}

/** A value typed as its field is on a record: a day from a calendar, a choice from its list, a record by its name. */
function TypedValue({
  label,
  field,
  value,
  onChange,
}: {
  label: string;
  field: FieldProps;
  value: WorkflowValue | undefined;
  onChange: (v: WorkflowValue | undefined) => void;
}): ReactElement {
  const id = useId();
  const [draft, setDraft] = useState<Draft>(() => toDraft(field, value));
  if (field.type === 'boolean')
    return (
      <OptionSelect
        aria-label={label}
        value={typeof value === 'boolean' ? String(value) : LEAVE}
        options={[
          { value: LEAVE, label: 'Not set' },
          { value: 'true', label: 'Yes' },
          { value: 'false', label: 'No' },
        ]}
        onValueChange={(v) => {
          onChange(v === LEAVE ? undefined : v === 'true');
        }}
      />
    );
  // Not required here: a value that is left out is simply not set by the step.
  const { required: _r, fillFrom: _f, ...free } = field;
  const read = fromDraft(free, draft);
  return (
    <div className="flex flex-col gap-1">
      <FieldInput
        field={{
          id: `field:${field.object}.${field.key}`,
          type: 'field',
          props: free,
          ownership: {},
          definedBy: 'tenant',
          propSources: {},
        }}
        value={draft}
        control={{ id, 'aria-label': label, 'aria-invalid': !read.ok }}
        onChange={(d) => {
          setDraft(d);
          const next = fromDraft(free, d);
          onChange(next.ok && next.value !== null ? (next.value as WorkflowValue) : undefined);
        }}
      />
      {read.ok ? null : <p className="text-xs text-refused">{read.error}</p>}
    </div>
  );
}

/** The values a step sets on a record: one row per field, each typed as the field is. */
export function FieldValues({
  fields,
  values,
  onChange,
  variables,
}: {
  fields: readonly FieldProps[];
  values: Readonly<Record<string, WorkflowValue>>;
  onChange: (v: Record<string, WorkflowValue>) => void;
  variables: readonly Variable[];
}): ReactElement {
  return (
    <div className="flex flex-col gap-4">
      {fields.map((f) => (
        <ValueInput
          key={`${f.object}.${f.key}`}
          label={`${f.label}${f.required === true ? ' (required)' : ''}`}
          field={f}
          value={values[f.key]}
          variables={variables}
          onChange={(v) => {
            const { [f.key]: _old, ...rest } = values;
            onChange(v === undefined ? rest : { ...rest, [f.key]: v });
          }}
        />
      ))}
    </div>
  );
}
