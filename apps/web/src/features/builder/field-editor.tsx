import { FieldMore, moreProps, numberProblem, readMore } from './field-more';
import { type FieldInfo, layerName } from '../../shared/metadata/metadata';
import { Button, Checkbox, FormField, Input, OptionSelect, SimpleDialog, Textarea } from '@ew/ui/components';
import { changeProps, defineField, keyFromLabel, removeComponent, restoreProps } from '../../shared/metadata/changes';
import { FIELD_TYPES, type FieldType } from '@ew/shared/contracts';
import { ErrorNote } from '../../shared/ui/page';
import { type ReactElement, useState } from 'react';
import { calculationOf } from './domain/calculations';
import { isFileField } from '../../shared/format/files';
import { useWorkspace } from '../../shared/workspace/workspace';
import { useApply } from '../../shared/metadata/apply';
import { Source, TYPE_LABEL } from './object-builder';

export function FieldEditor({
  objectKey,
  field,
  onClose,
}: {
  objectKey: string;
  field: FieldInfo | undefined;
  onClose: () => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const { run, error, busy, confirm } = useApply();
  const p0 = field?.props;
  const [label, setLabel] = useState(p0?.label ?? '');
  const [type, setType] = useState<FieldType>(p0?.type ?? 'text');
  const [description, setDescription] = useState(p0?.description ?? '');
  const [required, setRequired] = useState(p0?.required === true);
  const [hidden, setHidden] = useState(p0?.hidden === true);
  const [more, setMore] = useState(() => readMore(p0));
  const [remind, setRemind] = useState(p0?.remind === undefined ? '' : String(p0.remind));
  const [options, setOptions] = useState((p0?.options ?? []).map((o) => o.label).join('\n'));
  const [target, setTarget] = useState(p0?.target);
  const [currency, setCurrency] = useState(p0?.currency ?? '');
  const [most, setMost] = useState(p0?.maxFiles === undefined ? '' : String(p0.maxFiles));
  const key = p0?.key ?? keyFromLabel(label);
  const isNew = field === undefined;
  const locked = (prop: string): boolean => field !== undefined && field.definedBy !== 'tenant' && field.ownership[prop] === 'locked';
  const withOptions = type === 'select' || type === 'multiSelect' || type === 'status';
  const optionList = options
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => ({ id: p0?.options?.find((o) => o.label === l)?.id ?? (keyFromLabel(l) || l.toLowerCase()), label: l }));
  const props: Record<string, unknown> = {
    label,
    ...(description !== '' ? { description } : {}),
    required,
    hidden,
    ...(withOptions ? { options: optionList } : {}),
    ...(type === 'relation' && target !== undefined ? { target } : {}),
    // Undefined takes an earlier reminder off again.
    ...(type === 'date' || type === 'datetime' ? { remind: remind === '' ? undefined : Number(remind) } : {}),
    ...moreProps(more, p0),
    ...(type === 'money' && currency !== '' ? { currency: currency.toUpperCase() } : {}),
    ...(isFileField({ type }) && most !== '' ? { maxFiles: Number(most) } : {}),
  };
  const save = (): void => {
    if (isNew) run(`Add field ${label}`, [defineField(objectKey, { key, type, ...props })], onClose);
    else {
      const changed = Object.fromEntries(
        Object.entries(props).filter(
          ([k, v]) =>
            JSON.stringify(v) !==
            JSON.stringify((field.props as Record<string, unknown>)[k] ?? (k === 'required' || k === 'hidden' ? false : undefined)),
        ),
      );
      if (Object.keys(changed).length === 0) onClose();
      else run(`Change field ${field.props.label}`, [changeProps(meta, field, changed)], onClose);
    }
  };
  const ownChanges =
    field !== undefined && field.definedBy !== 'tenant'
      ? Object.entries(field.propSources)
          .filter(([, s]) => s === 'tenant')
          .map(([k]) => k)
      : [];
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={isNew ? 'New field' : `Field: ${field.props.label}`}
      description={
        field && field.definedBy !== 'tenant'
          ? `From ${layerName(field.definedBy).toLowerCase()}. Your changes are kept on top of it and survive module upgrades.`
          : undefined
      }
      actions={
        <>
          {field?.definedBy === 'tenant' && !calculationOf(meta, field) ? (
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => {
                run(`Delete field ${field.props.label}`, [removeComponent(meta, field)], onClose);
              }}
            >
              Delete field
            </Button>
          ) : null}
          {ownChanges.length > 0 && field ? (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                const op = restoreProps(meta, field, ownChanges);
                if (op) run(`Restore field ${field.props.label}`, [op], onClose);
              }}
            >
              Undo my changes
            </Button>
          ) : null}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              busy || label === '' || key === '' || (more.sequence !== undefined && numberProblem(more.sequence.pattern) !== undefined)
            }
            onClick={save}
          >
            {isNew ? 'Add field' : 'Save field'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Label" hint={field ? <Source c={field} prop="label" /> : key ? `Key: ${key}` : undefined}>
            {(p) => (
              <Input
                {...p}
                disabled={locked('label')}
                value={label}
                onChange={(e) => {
                  setLabel(e.target.value);
                }}
              />
            )}
          </FormField>
          <FormField label="Type" hint={isNew ? undefined : 'The type cannot change once records may hold values.'}>
            {(p) => (
              <OptionSelect
                {...p}
                disabled={!isNew}
                value={type}
                onValueChange={(v) => {
                  setType(v as FieldType);
                  setMore({});
                }}
                options={FIELD_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))}
              />
            )}
          </FormField>
        </div>
        <FormField label="Description" hint="Shown under the field on forms.">
          {(p) => (
            <Textarea
              {...p}
              disabled={locked('description')}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
              }}
            />
          )}
        </FormField>
        {withOptions ? (
          <FormField label="Choices" hint="One per line.">
            {(p) => (
              <Textarea
                {...p}
                disabled={locked('options')}
                value={options}
                onChange={(e) => {
                  setOptions(e.target.value);
                }}
              />
            )}
          </FormField>
        ) : null}
        {type === 'relation' ? (
          <FormField label="Links to">
            {(p) => (
              <OptionSelect
                {...p}
                disabled={!isNew}
                value={target}
                placeholder="Choose an object"
                onValueChange={setTarget}
                options={meta.objects().map((o) => ({ value: o.props.key, label: o.props.labelPlural }))}
              />
            )}
          </FormField>
        ) : null}
        {type === 'date' || type === 'datetime' ? (
          <FormField
            label="Remind, days before"
            hint="In the morning: the people named on the record, or its maker. 0 is on the day; leave empty for no reminder."
          >
            {(p) => (
              <Input
                {...p}
                className="w-24"
                inputMode="numeric"
                maxLength={3}
                disabled={locked('remind')}
                value={remind}
                onChange={(e) => {
                  setRemind(e.target.value.replace(/\D/g, ''));
                }}
              />
            )}
          </FormField>
        ) : null}
        {type === 'money' ? (
          <FormField label="Currency" hint="Leave empty to choose a currency on each record.">
            {(p) => (
              <Input
                {...p}
                className="w-24 uppercase"
                maxLength={3}
                value={currency}
                onChange={(e) => {
                  setCurrency(e.target.value);
                }}
              />
            )}
          </FormField>
        ) : null}
        {isFileField({ type }) ? (
          <FormField label="Most files" hint="How many one record may hold: 1 to 20. Leave empty for 10.">
            {(p) => (
              <Input
                {...p}
                type="number"
                min={1}
                max={20}
                className="w-24"
                disabled={locked('maxFiles')}
                value={most}
                onChange={(e) => {
                  setMost(e.target.value);
                }}
              />
            )}
          </FormField>
        ) : null}
        <FieldMore
          object={objectKey}
          fieldKey={key}
          type={type}
          target={target}
          options={optionList}
          more={more}
          locked={locked}
          onChange={setMore}
        />
        <label className="inline-flex items-center gap-2">
          <Checkbox
            disabled={locked('required')}
            checked={required}
            onCheckedChange={(v) => {
              setRequired(v === true);
            }}
          />
          Required
        </label>
        <label className="inline-flex items-center gap-2">
          <Checkbox
            disabled={locked('hidden')}
            checked={hidden}
            onCheckedChange={(v) => {
              setHidden(v === true);
            }}
          />
          Hidden from lists and forms
        </label>
        {error ? <ErrorNote error={error} /> : null}
      </div>
      {confirm}
    </SimpleDialog>
  );
}
