import { FormField } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { startingValue } from '@ew/shared/contracts';
import { useWorkspace } from '../../shared/workspace/workspace';
import type { FieldInfo } from '../../shared/metadata/metadata';
import { todayIn } from '../../shared/format/periods';
import { fromDraft, toDraft, type Draft } from '../../shared/format/values';
import { FieldInput } from './fields/field-input';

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
  const { settings } = useWorkspace();
  const today = todayIn(settings.timeZone);
  const start = (): Record<string, Draft> =>
    Object.fromEntries(
      fields.map((f) => [
        f.props.key,
        toDraft(f.props, initial ? initial[f.props.key] : (defaults?.[f.props.key] ?? startingValue(f.props, today))),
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
  record,
}: {
  fields: readonly FieldInfo[];
  form: FormState;
  disabled?: boolean;
  columns?: 1 | 2;
  properties?: boolean;
  /** The record being changed; none while it is new. */
  record?: string;
}): ReactElement {
  const one = (f: FieldInfo): ReactElement => (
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
          chips={properties !== true}
          record={record}
          beside={form.drafts}
          {...(disabled !== undefined ? { disabled } : {})}
        />
      )}
    </FormField>
  );
  if (properties === true || columns === 2)
    return <div className={properties === true ? 'flex flex-col gap-3' : 'grid gap-x-6 gap-y-4 sm:grid-cols-2'}>{fields.map(one)}</div>;
  // A form: short fields (amounts, numbers, dates) side by side in pairs, the rest full width.
  const rows: FieldInfo[][] = [];
  for (const f of fields) {
    const last = rows.at(-1);
    if (SHORT.has(f.props.type) && last !== undefined && last.length === 1 && last[0] !== undefined && SHORT.has(last[0].props.type))
      last.push(f);
    else rows.push([f]);
  }
  return (
    <div className="flex flex-col gap-[18px] [&_[data-slot=input-group]]:h-[38px] [&_[data-slot=select-trigger]]:h-[38px] [&_input:not([type=checkbox])]:h-[38px]">
      {rows.map((r) =>
        r.length === 2 ? (
          <div key={r.map((f) => f.id).join('+')} className="grid grid-cols-2 gap-3.5">
            {r.map(one)}
          </div>
        ) : (
          r.map(one)
        ),
      )}
    </div>
  );
}

/** Field types short enough to sit two to a row in a form. */
const SHORT: ReadonlySet<string> = new Set(['money', 'integer', 'decimal', 'date', 'datetime', 'percent']);
