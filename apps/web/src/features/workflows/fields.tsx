import type { WorkflowValue } from '@ew/shared/contracts';
import { ActionMenu, Button, Input, Textarea, Toggle } from '@ew/ui/components';
import { Braces } from 'lucide-react';
import type { ReactElement } from 'react';
import { isFormula, valueFrom, valueText, type Variable } from './domain/workflows';

/**
 * A value of a step: typed text, or a formula over the data before it. "Insert data" adds a
 * reference to the trigger's or an earlier step's data, and turns the box into a formula.
 */
export function ValueInput({
  label,
  value,
  onChange,
  variables,
  multiline,
  placeholder,
  formulaOnly,
}: {
  label: string;
  value: WorkflowValue | undefined;
  onChange: (v: WorkflowValue | undefined) => void;
  variables: readonly Variable[];
  multiline?: boolean;
  placeholder?: string;
  /** The value must be a formula (a record to update, a list to repeat over). */
  formulaOnly?: boolean;
}): ReactElement {
  const formula = formulaOnly === true || isFormula(value);
  const text = valueText(value);
  const set = (t: string, asFormula = formula): void => {
    onChange(valueFrom(t, asFormula));
  };
  const insert = (path: string): void => {
    // One record or one list: the pick takes the place of what was there.
    if (formulaOnly === true) set(path, true);
    else if (formula) set(text.trim() === '' ? path : `${text} & ${path}`, true);
    else if (text.trim() === '') set(path, true);
    // Text becomes a formula that joins the text and the data.
    else set(`${JSON.stringify(text)} & ${path}`, true);
  };
  const box = multiline ? (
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
      placeholder={placeholder}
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
          {formulaOnly === true ? null : (
            <Toggle
              size="sm"
              aria-label={`Write ${label} as a formula`}
              pressed={formula}
              onPressedChange={(on) => {
                set(text, on);
              }}
            >
              <span className="text-xs">fx</span>
            </Toggle>
          )}
          <ActionMenu
            label={`Insert data into ${label}`}
            trigger={
              <Button variant="ghost" size="sm" disabled={variables.length === 0}>
                <Braces aria-hidden />
                Insert data
              </Button>
            }
            items={variables.map((v, i) => ({
              label: `${v.group} › ${v.label}`,
              separated: i > 0 && variables[i - 1]?.group !== v.group,
              onSelect: () => {
                insert(v.path);
              },
            }))}
          />
        </div>
      </div>
      {box}
    </div>
  );
}

/** The values a step sets on a record: one row per field, each a ValueInput. */
export function FieldValues({
  fields,
  values,
  onChange,
  variables,
}: {
  fields: readonly { key: string; label: string; required?: boolean }[];
  values: Readonly<Record<string, WorkflowValue>>;
  onChange: (v: Record<string, WorkflowValue>) => void;
  variables: readonly Variable[];
}): ReactElement {
  return (
    <div className="flex flex-col gap-4">
      {fields.map((f) => (
        <ValueInput
          key={f.key}
          label={`${f.label}${f.required === true ? ' (required)' : ''}`}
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
