import { Checkbox, Input, OptionSelect, Switch, Textarea, cn } from '@ew/ui/components';
import type { ReactElement } from 'react';
import type { FieldInfo } from '../../../shared/metadata/metadata';
import { useCopiedValue } from './copied-value';
import { FileInput } from './files';
import { PersonInput } from './person-input';
import { NOTHING, RelationInput, nothing } from './relation-input';
import { filesDraft, type Draft } from '../../../shared/format/values';
import { useWorkspace } from '../../../shared/workspace/workspace';

interface ControlProps {
  id: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  required?: boolean;
}

/** Text boxes the browser helps with: a picker, or the right keyboard on a phone. */
const TYPED = {
  date: { type: 'date' },
  datetime: { type: 'datetime-local' },
  email: { type: 'email', autoComplete: 'off' },
  phone: { type: 'tel' },
  url: { type: 'url' },
} as const;

/** The control for one field, chosen by its type. */
export function FieldInput({
  field,
  value,
  onChange,
  control,
  disabled,
  chips,
  record,
  beside,
}: {
  field: FieldInfo;
  value: Draft;
  onChange: (d: Draft) => void;
  control: ControlProps;
  disabled?: boolean;
  /** Show a select with a few options as buttons. */
  chips?: boolean;
  /** The record being changed; none while it is new. */
  record?: string | undefined;
  /** What the other fields hold, for a field that takes its value from a record picked in one of them. */
  beside?: Readonly<Record<string, unknown>>;
}): ReactElement {
  const f = field.props;
  const base = useWorkspace().settings.locale.baseCurrency;
  const text = typeof value === 'string' ? value : '';
  const copied = useCopiedValue(field, beside);
  const blank = copied !== undefined ? { placeholder: copied } : {};
  const common = { ...control, ...(disabled !== undefined ? { disabled } : {}) };
  switch (f.type) {
    case 'longText':
      return (
        <Textarea
          {...common}
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      );
    case 'json':
      return (
        <Textarea
          {...common}
          className="font-mono text-sm"
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      );
    case 'boolean':
      // In a row of its own so the form's full-width rule does not stretch it.
      return (
        <span className="flex h-8 items-center gap-2">
          <Switch
            {...common}
            checked={value === true}
            onCheckedChange={(v) => {
              onChange(v);
            }}
          />
          <span aria-hidden className="text-sm text-ink-muted">
            {value === true ? 'Yes' : 'No'}
          </span>
        </span>
      );
    case 'integer':
    case 'decimal':
      return (
        <Input
          {...common}
          {...blank}
          inputMode="decimal"
          className="text-right"
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      );
    case 'date':
    case 'datetime':
    case 'email':
    case 'phone':
    case 'url':
      return (
        <Input
          {...common}
          {...TYPED[f.type]}
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      );
    case 'select':
    case 'status':
      // A few choices read best as buttons (a form asks for this); more go in a list.
      if (chips === true && f.type === 'select' && (f.options ?? []).length > 0 && (f.options ?? []).length <= 4)
        return (
          <div role="radiogroup" aria-label={f.label} className="flex flex-wrap gap-1.5">
            {(f.options ?? []).map((o) => {
              const on = text === o.id;
              return (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={disabled}
                  onClick={() => {
                    onChange(on && f.required !== true ? '' : o.id);
                  }}
                  className={cn(
                    'h-[34px] rounded-[9px] border px-3.5 font-medium transition-colors',
                    on ? 'border-primary bg-primary text-primary-ink' : 'border-rule bg-paper text-ink hover:bg-sunken',
                  )}
                >
                  {o.label}
                </button>
              );
            })}
          </div>
        );
      return (
        <OptionSelect
          {...common}
          value={text === '' ? undefined : text}
          onValueChange={(v) => {
            onChange(v === NOTHING ? '' : v);
          }}
          options={[...nothing(f, text), ...(f.options ?? []).map((o) => ({ value: o.id, label: o.label }))]}
          placeholder="Choose"
        />
      );
    case 'multiSelect': {
      const chosen = Array.isArray(value) ? value : [];
      return (
        <fieldset {...common} className="flex flex-wrap gap-x-4 gap-y-1">
          {(f.options ?? []).map((o) => (
            <label key={o.id} className="inline-flex items-center gap-1.5 text-ink">
              <Checkbox
                checked={chosen.includes(o.id)}
                {...(disabled !== undefined ? { disabled } : {})}
                onCheckedChange={(v) => {
                  onChange(v === true ? [...chosen, o.id] : chosen.filter((c) => c !== o.id));
                }}
              />
              {o.label}
            </label>
          ))}
        </fieldset>
      );
    }
    case 'money': {
      const m = typeof value === 'object' && 'amount' in value ? value : { amount: '', currency: f.currency ?? '' };
      return (
        <div className="flex gap-2">
          <Input
            {...common}
            {...blank}
            inputMode="decimal"
            className="text-right"
            value={m.amount}
            onChange={(e) => {
              // An amount is in the workspace's currency until someone says otherwise.
              onChange({ amount: e.target.value, currency: m.currency === '' ? base : m.currency });
            }}
          />
          {f.currency !== undefined ? (
            <span className="inline-flex h-8 items-center text-ink-muted">{f.currency}</span>
          ) : (
            <Input
              aria-label={`${f.label} currency`}
              className="w-20 uppercase"
              maxLength={3}
              placeholder={base}
              value={m.currency}
              {...(disabled !== undefined ? { disabled } : {})}
              onChange={(e) => {
                onChange({ ...m, currency: e.target.value });
              }}
            />
          )}
        </div>
      );
    }
    case 'file':
    case 'image':
      return (
        <FileInput field={field} record={record} value={filesDraft(value)} onChange={onChange} control={control} disabled={disabled} />
      );
    case 'person':
      return <PersonInput value={text} required={f.required === true} onChange={onChange} control={common} />;
    case 'relation':
      return <RelationInput field={field} value={text} onChange={onChange} control={common} />;
    default:
      return (
        <Input
          {...common}
          {...blank}
          maxLength={f.maxLength}
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      );
  }
}
