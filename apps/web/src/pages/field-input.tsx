import { Checkbox, Input, OptionSelect, Switch, Textarea, cn } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { useRead, useWorkspace } from '../app/workspace';
import type { FieldInfo } from '../domain/metadata';
import { FileInput } from './record/files';
import { asText, filesDraft, type Draft, type RecordJson } from '../domain/values';

interface ControlProps {
  id: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  required?: boolean;
}

/** The control for one field, chosen by its type. */
export function FieldInput({
  field,
  value,
  onChange,
  control,
  disabled,
  chips,
  record,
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
}): ReactElement {
  const f = field.props;
  const text = typeof value === 'string' ? value : '';
  // Left empty, it takes its value from the record that is picked beside it.
  const blank = f.fillFrom !== undefined ? { placeholder: 'Automatic' } : {};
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
      return (
        <Input
          {...common}
          type="date"
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      );
    case 'datetime':
      return (
        <Input
          {...common}
          type="datetime-local"
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      );
    case 'email':
      return (
        <Input
          {...common}
          type="email"
          autoComplete="off"
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      );
    case 'phone':
      return (
        <Input
          {...common}
          type="tel"
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      );
    case 'url':
      return (
        <Input
          {...common}
          type="url"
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
                    onChange(on ? '' : o.id);
                  }}
                  className={cn(
                    'h-[34px] rounded-[9px] border px-3.5 font-medium transition-colors',
                    on ? 'border-ink bg-ink text-paper' : 'border-rule bg-paper text-ink hover:bg-sunken',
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
          onValueChange={onChange}
          options={(f.options ?? []).map((o) => ({ value: o.id, label: o.label }))}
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
              onChange({ ...m, amount: e.target.value });
            }}
          />
          {f.currency !== undefined ? (
            <span className="inline-flex h-8 items-center text-ink-muted">{f.currency}</span>
          ) : (
            <Input
              aria-label={`${f.label} currency`}
              className="w-20 uppercase"
              maxLength={3}
              placeholder="KES"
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
    case 'relation':
      return <RelationInput field={field} value={text} onChange={onChange} control={common} />;
    default:
      return (
        <Input
          {...common}
          maxLength={f.maxLength}
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      );
  }
}

/** Pick a related record by its title. */
function RelationInput({
  field,
  value,
  onChange,
  control,
}: {
  field: FieldInfo;
  value: string;
  onChange: (d: Draft) => void;
  control: ControlProps & { disabled?: boolean };
}): ReactElement {
  const { meta } = useWorkspace();
  const target = field.props.target ?? '';
  const list = useRead<{ records: RecordJson[] }>('records.list', { object: target, limit: 200 }, { enabled: target !== '' });
  const title = meta.titleField(target);
  const options = (list.data?.records ?? []).map((r) => ({ value: r.id, label: title ? asText(r.values[title.props.key]) || r.id : r.id }));
  return (
    <OptionSelect
      {...control}
      value={value === '' ? undefined : value}
      onValueChange={onChange}
      options={options}
      placeholder={list.isLoading ? 'Loading' : 'Choose'}
    />
  );
}
