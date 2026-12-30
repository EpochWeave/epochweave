import { Button, FormField, OptionSelect, SimpleDialog } from '@ew/ui/components';
import type { Capacity, FieldType } from '@ew/shared/contracts';
import { useState, type ReactElement } from 'react';
import { useApply } from '../../shared/metadata/apply';
import { changeProps, isLocked } from '../../shared/metadata/changes';
import type { WorkspaceMeta } from '../../shared/metadata/metadata';
import { ErrorNote, Section } from '../../shared/ui/page';
import { useWorkspace } from '../../shared/workspace/workspace';
import { Ticks } from './parts';

const NONE = '__none__';
const NUMBERS: readonly FieldType[] = ['integer', 'decimal'];
const DATES: readonly FieldType[] = ['date', 'datetime'];

interface Choice {
  readonly value: string;
  readonly label: string;
  readonly type: FieldType;
}

/** Fields of the object, and of the records it links to, of some kinds. */
function ownOrLinked(meta: WorkspaceMeta, object: string, types: readonly FieldType[]): Choice[] {
  const fields = meta.allFields(object);
  const own = fields
    .filter((f) => types.includes(f.props.type))
    .map((f) => ({ value: f.props.key, label: f.props.label, type: f.props.type }));
  const linked = fields.flatMap((l) =>
    l.props.type === 'relation' && l.props.target !== undefined
      ? meta
          .allFields(l.props.target)
          .filter((f) => types.includes(f.props.type))
          .map((f) => ({ value: `${l.props.key}.${f.props.key}`, label: `${l.props.label}: ${f.props.label}`, type: f.props.type }))
      : [],
  );
  return [...own, ...linked];
}

/** What records of an object take of something there is only so much of: rooms, chairs, vehicles (ADR 0049). */
export function CapacitySection({ object }: { object: string }): ReactElement | null {
  const { meta } = useWorkspace();
  const [editing, setEditing] = useState(false);
  const o = meta.object(object);
  const links = meta
    .allFields(object)
    .filter((f) => f.props.type === 'relation' && meta.allFields(f.props.target ?? '').some((x) => NUMBERS.includes(x.props.type)));
  if (!o || (links.length === 0 && !o.props.capacity)) return null;
  const c = o.props.capacity;
  const name = (path: string): string => {
    const [first = '', second] = path.split('.');
    const f = meta.field(object, first);
    if (second === undefined) return f?.props.label ?? first;
    return `${f?.props.label ?? first}: ${meta.field(f?.props.target ?? '', second)?.props.label ?? second}`;
  };
  const many = o.props.labelPlural.toLowerCase();
  return (
    <Section
      title="What can run out"
      actions={
        <Button
          size="sm"
          disabled={isLocked(o, 'capacity')}
          onClick={() => {
            setEditing(true);
          }}
        >
          {c ? 'Change' : 'Set up'}
        </Button>
      }
    >
      {c ? (
        <p>
          {o.props.labelPlural} take {c.quantity !== undefined ? name(c.quantity).toLowerCase() : 'one'} of {name(c.resource).toLowerCase()}
          , from {name(c.from).toLowerCase()} to {name(c.to).toLowerCase()}. No save may take more than its{' '}
          {meta.field(meta.field(object, c.resource)?.props.target ?? '', c.limit)?.props.label.toLowerCase() ?? c.limit}.
        </p>
      ) : (
        <p className="text-ink-muted">
          If {many} take something there is only so much of, such as a room for some nights, set it up here and it is never given out twice.
        </p>
      )}
      {editing ? (
        <CapacityDialog
          object={object}
          start={c}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
    </Section>
  );
}

function CapacityDialog({ object, start, onClose }: { object: string; start: Capacity | undefined; onClose: () => void }): ReactElement {
  const { meta } = useWorkspace();
  const { run, error, busy, confirm } = useApply();
  const o = meta.object(object);
  const many = o?.props.labelPlural.toLowerCase() ?? 'records';
  const [c, setC] = useState<Partial<Capacity>>(start ?? {});
  const links = meta
    .allFields(object)
    .filter((f) => f.props.type === 'relation' && meta.allFields(f.props.target ?? '').some((x) => NUMBERS.includes(x.props.type)));
  const target = links.find((l) => l.props.key === c.resource)?.props.target;
  const limits = meta.allFields(target ?? '').filter((f) => NUMBERS.includes(f.props.type));
  const dates = ownOrLinked(meta, object, DATES);
  const from = dates.find((d) => d.value === c.from);
  // Both ends are of one kind, and one link away at most through the same link.
  const link = c.from?.includes('.') === true ? c.from.split('.')[0] : undefined;
  const ends = dates.filter(
    (d) =>
      d.value !== c.from &&
      (!from || d.type === from.type) &&
      (link === undefined ? !d.value.includes('.') : d.value.startsWith(`${link}.`)),
  );
  const stages = ownOrLinked(meta, object, ['status', 'select']).filter(
    (s) => link === undefined || !s.value.includes('.') || s.value.startsWith(`${link}.`),
  );
  const optionsOf = (path: string | undefined): { value: string; label: string }[] => {
    const [first = '', second] = (path ?? '').split('.');
    const f = second === undefined ? meta.field(object, first) : meta.field(meta.field(object, first)?.props.target ?? '', second);
    return (f?.props.options ?? []).map((x) => ({ value: x.id, label: x.label }));
  };
  const set = (patch: Partial<Capacity>): void => {
    setC((x) => Object.fromEntries(Object.entries({ ...x, ...patch }).filter(([, v]) => v !== undefined)));
  };
  const ready =
    c.resource !== undefined &&
    c.limit !== undefined &&
    c.from !== undefined &&
    c.to !== undefined &&
    (c.while === undefined || c.while.in.length > 0);
  if (!o) return <></>;
  return (
    <SimpleDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`What ${many} take`}
      description="Checked on every save, also when two people save at the same moment."
      actions={
        <>
          {start && o.definedBy === 'tenant' ? (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                run(`Stop counting what ${many} take`, [changeProps(meta, o, { capacity: undefined })], onClose);
              }}
            >
              Stop counting
            </Button>
          ) : null}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || !ready}
            onClick={() => {
              run(`Count what ${many} take`, [changeProps(meta, o, { capacity: c })], onClose);
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="They take">
            {(p) => (
              <OptionSelect
                {...p}
                value={c.resource}
                placeholder="Choose a link"
                options={links.map((l) => ({ value: l.props.key, label: l.props.label }))}
                onValueChange={(resource) => {
                  set({ resource, limit: undefined });
                }}
              />
            )}
          </FormField>
          <FormField label="How many each">
            {(p) => (
              <OptionSelect
                {...p}
                value={c.quantity ?? NONE}
                options={[
                  { value: NONE, label: 'One' },
                  ...meta
                    .allFields(object)
                    .filter((f) => NUMBERS.includes(f.props.type))
                    .map((f) => ({ value: f.props.key, label: f.props.label })),
                ]}
                onValueChange={(v) => {
                  set({ quantity: v === NONE ? undefined : v });
                }}
              />
            )}
          </FormField>
          <FormField label="From">
            {(p) => (
              <OptionSelect
                {...p}
                value={c.from}
                placeholder="Choose a date"
                options={dates}
                onValueChange={(v) => {
                  set({ from: v, to: undefined });
                }}
              />
            )}
          </FormField>
          <FormField label="To">
            {(p) => (
              <OptionSelect
                {...p}
                value={c.to}
                placeholder="Choose a date"
                options={ends}
                onValueChange={(to) => {
                  set({ to });
                }}
              />
            )}
          </FormField>
        </div>
        <FormField label="How many there are" hint={target === undefined ? 'Choose what they take first.' : undefined}>
          {(p) => (
            <OptionSelect
              {...p}
              disabled={target === undefined}
              value={c.limit}
              placeholder="Choose a number field"
              options={limits.map((f) => ({ value: f.props.key, label: f.props.label }))}
              onValueChange={(limit) => {
                set({ limit });
              }}
            />
          )}
        </FormField>
        {stages.length > 0 ? (
          <FormField label="They count while">
            {(p) => (
              <OptionSelect
                {...p}
                value={c.while?.field ?? NONE}
                options={[{ value: NONE, label: 'Always' }, ...stages]}
                onValueChange={(field) => {
                  set({ while: field === NONE ? undefined : { field, in: [] }, openWhile: undefined });
                }}
              />
            )}
          </FormField>
        ) : null}
        {c.while ? (
          <Ticks
            choices={optionsOf(c.while.field)}
            chosen={c.while.in}
            onChange={(chosen) => {
              if (c.while) set({ while: { ...c.while, in: chosen } });
            }}
          />
        ) : null}
        {error ? <ErrorNote error={error} /> : null}
      </div>
      {confirm}
    </SimpleDialog>
  );
}
