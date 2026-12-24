import { FormField } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import type { FieldInfo } from '../domain/metadata';
import { fromDraft, toDraft, type Draft } from '../domain/values';
import { FieldInput } from './field-input';

export interface FormState {
  readonly drafts: Record<string, Draft>;
  readonly errors: Record<string, string>;
  readonly set: (key: string, d: Draft) => void;
  /** The values to send, or undefined after marking what to fix. Only changed fields when `initial` was given. */
  readonly collect: () => Record<string, unknown> | undefined;
  readonly dirty: boolean;
  readonly reset: () => void;
}

/**
 * Form state for a record's fields. `initial`: the record being edited (only changed fields are
 * sent). `defaults`: starting values of a new record, such as those its list's filters imply.
 */
export function useRecordForm(
  fields: readonly FieldInfo[],
  initial?: Readonly<Record<string, unknown>>,
  defaults?: Readonly<Record<string, unknown>>,
): FormState {
  const start = (): Record<string, Draft> =>
    Object.fromEntries(
      fields.map((f) => [
        f.props.key,
        toDraft(f.props, initial ? initial[f.props.key] : (defaults?.[f.props.key] ?? f.props.defaultValue)),
      ]),
    );
  const [drafts, setDrafts] = useState<Record<string, Draft>>(start);
  const [base, setBase] = useState<Record<string, Draft>>(start);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const same = (a: Draft | undefined, b: Draft | undefined): boolean => JSON.stringify(a) === JSON.stringify(b);
  return {
    drafts,
    errors,
    dirty: fields.some((f) => !same(drafts[f.props.key], base[f.props.key])),
    set: (key, d) => {
      setDrafts((x) => ({ ...x, [key]: d }));
      setErrors((x) => {
        const { [key]: _gone, ...rest } = x;
        return rest;
      });
    },
    reset: () => {
      const s = start();
      setDrafts(s);
      setBase(s);
      setErrors({});
    },
    collect: () => {
      const out: Record<string, unknown> = {};
      const errs: Record<string, string> = {};
      for (const f of fields) {
        const k = f.props.key;
        if (initial && same(drafts[k], base[k])) continue;
        const r = fromDraft(f.props, drafts[k] ?? '');
        if (r.ok) out[k] = r.value;
        else errs[k] = r.error;
      }
      setErrors(errs);
      return Object.keys(errs).length > 0 ? undefined : out;
    },
  };
}

/**
 * Fields of a record as a form: labels above controls (one or two columns), or as a list of
 * properties with each label beside its value (a record's page).
 */
export function RecordFields({
  fields,
  form,
  disabled,
  columns = 1,
  properties,
}: {
  fields: readonly FieldInfo[];
  form: FormState;
  disabled?: boolean;
  columns?: 1 | 2;
  properties?: boolean;
}): ReactElement {
  return (
    <div
      className={
        properties === true ? 'flex flex-col gap-3' : columns === 2 ? 'grid gap-x-6 gap-y-4 sm:grid-cols-2' : 'flex flex-col gap-4'
      }
    >
      {fields.map((f) => (
        <FormField
          key={f.id}
          layout={properties === true ? 'inline' : 'stacked'}
          label={f.props.label}
          hint={f.props.description}
          error={form.errors[f.props.key]}
          required={f.props.required === true}
        >
          {(control) => (
            <FieldInput
              field={f}
              value={form.drafts[f.props.key] ?? ''}
              onChange={(d) => {
                form.set(f.props.key, d);
              }}
              control={control}
              {...(disabled !== undefined ? { disabled } : {})}
            />
          )}
        </FormField>
      ))}
    </div>
  );
}
