import { Button, FormField, Input, OptionSelect, SimpleDialog } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { ErrorNote } from '../../shared/ui/page';
import { useWorkspace } from '../../shared/workspace/workspace';
import { datesOf, figuresName, numbersOf, splitsOf, type Figures, measureName } from './domain/figures';

const NONE = '__none__';
const BUCKETS = [
  { value: 'day', label: 'day' },
  { value: 'week', label: 'week' },
  { value: 'month', label: 'month' },
  { value: 'year', label: 'year' },
] as const;

/** Choose figures: what of which records, split by what, and by which date. For a new report, or one more part of one. */
export function FiguresDialog({
  title,
  named,
  action,
  busy = false,
  error,
  onDone,
  onClose,
}: {
  title: string;
  /** Ask for the report's name too. */
  named: boolean;
  action: string;
  busy?: boolean;
  error?: unknown;
  onDone: (f: Figures, name: string) => void;
  onClose: () => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const start = (object: string): Figures => {
    const [date] = datesOf(meta, object);
    const [split] = splitsOf(meta, object);
    return { object, op: 'count', ...(split ? { by: split.key } : {}), ...(date ? { date: date.key } : {}) };
  };
  const [f, setF] = useState<Figures>(() => start(meta.objects()[0]?.props.key ?? ''));
  const [name, setName] = useState('');
  const many = meta.object(f.object)?.props.labelPlural ?? '';
  const numbers = numbersOf(meta, f.object);
  const dates = datesOf(meta, f.object);
  const { field: _field, ...counted } = f;
  const { by: _by, bucket: _bucket, ...unsplit } = f;
  const suggestion = figuresName(meta, f);
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={title}
      description="Everything about it can be changed afterwards: the chart, its colours, and what else is on the page."
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || f.object === ''}
            onClick={() => {
              onDone(f, name.trim() || suggestion);
            }}
          >
            {action}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="About">
          {(p) => (
            <OptionSelect
              {...p}
              value={f.object}
              options={meta.objects().map((o) => ({ value: o.props.key, label: o.props.labelPlural }))}
              onValueChange={(object) => {
                setF(start(object));
              }}
            />
          )}
        </FormField>
        <FormField label="Show">
          {(p) => (
            <OptionSelect
              {...p}
              value={f.op === 'count' ? 'count' : `${f.op}:${f.field ?? ''}`}
              options={[
                { value: 'count', label: `How many ${many.toLowerCase()}` },
                ...numbers.map((n) => ({ value: `sum:${n.key}`, label: measureName('sum', n.label) })),
                ...numbers.map((n) => ({ value: `avg:${n.key}`, label: measureName('avg', n.label) })),
              ]}
              onValueChange={(v) => {
                const [op, field] = v.split(':');
                setF(
                  op === 'count' || field === undefined ? { ...counted, op: 'count' } : { ...f, op: op === 'avg' ? 'avg' : 'sum', field },
                );
              }}
            />
          )}
        </FormField>
        <FormField label="Split by">
          {(p) => (
            <OptionSelect
              {...p}
              value={f.by === undefined ? NONE : f.bucket !== undefined ? `${f.by}:${f.bucket}` : f.by}
              options={[
                { value: NONE, label: 'Nothing, one figure' },
                ...splitsOf(meta, f.object).map((x) => ({ value: x.key, label: x.label })),
                ...dates.flatMap((d) => BUCKETS.map((b) => ({ value: `${d.key}:${b.value}`, label: `${d.label}, by ${b.label}` }))),
              ]}
              onValueChange={(v) => {
                const [by = '', bucket] = v.split(':');
                const found = BUCKETS.find((b) => b.value === bucket)?.value;
                setF(v === NONE ? unsplit : { ...unsplit, by, ...(found !== undefined ? { bucket: found } : {}) });
              }}
            />
          )}
        </FormField>
        {dates.length > 0 ? (
          <FormField label="Dates of the report are">
            {(p) => (
              <OptionSelect
                {...p}
                value={f.date ?? NONE}
                options={[...dates.map((d) => ({ value: d.key, label: d.label })), { value: NONE, label: 'Not used, everything counts' }]}
                onValueChange={(v) => {
                  const { date: _date, ...rest } = f;
                  setF(v === NONE ? rest : { ...f, date: v });
                }}
              />
            )}
          </FormField>
        ) : null}
        {named ? (
          <div className="sm:col-span-2">
            <FormField label="Name">
              {(p) => (
                <Input
                  {...p}
                  placeholder={suggestion}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                  }}
                />
              )}
            </FormField>
          </div>
        ) : null}
      </div>
      {error ? <ErrorNote error={error} /> : null}
    </SimpleDialog>
  );
}
