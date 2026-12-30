import type { FieldProps, WorkflowStep, WorkflowValue } from '@ew/shared/contracts';
import { Button, FormField, Input, OptionSelect } from '@ew/ui/components';
import { Plus, X } from 'lucide-react';
import { Fragment, type ReactElement } from 'react';
import type { FieldInfo } from '../../shared/metadata/metadata';
import { isFileField } from '../../shared/format/files';
import { ConfirmButton } from '../../shared/ui/confirm-button';
import { useWorkspace } from '../../shared/workspace/workspace';
import { ConditionEditor } from './condition';
import { pathsOf, type AnyStep, type Path } from './domain/step-tree';
import { overOf, type Variable } from './domain/variables';
import { ValueInput } from './fields';

interface FormProps {
  readonly st: AnyStep;
  readonly onChange: (s: WorkflowStep) => void;
  readonly variables: readonly Variable[];
}

const MOST_PATHS = 20;

/** "Choose a path": what each path is called and when it is taken. What happens on it is on the canvas. */
export function PathsForm({ st, onChange, variables }: FormProps): ReactElement {
  const paths = pathsOf(st);
  const set = (next: readonly Path[]): void => {
    onChange({ ...st, branches: next });
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-ink-muted">
        The first path whose condition is true is taken. When none is, the steps under Otherwise run. Add the steps of each path on the
        canvas.
      </p>
      {paths.map((p, n) => {
        const name = p.label ?? `Path ${String(n + 1)}`;
        const remove = (): void => {
          set(paths.filter((_, i) => i !== n));
        };
        return (
          <section key={n} aria-label={name} className="flex flex-col gap-3 border-t border-rule pt-4">
            <div className="flex items-end gap-2">
              <FormField label={`Name of path ${String(n + 1)}`} className="flex-1">
                {(c) => (
                  <Input
                    {...c}
                    value={p.label ?? ''}
                    maxLength={120}
                    onChange={(e) => {
                      const { label: _l, ...rest } = p;
                      set(paths.map((x, i) => (i === n ? (e.target.value === '' ? rest : { ...rest, label: e.target.value }) : x)));
                    }}
                  />
                )}
              </FormField>
              {paths.length === 1 ? null : p.steps.length === 0 ? (
                <Button variant="ghost" size="icon" aria-label={`Remove ${name}`} onClick={remove}>
                  <X aria-hidden />
                </Button>
              ) : (
                <ConfirmButton
                  label={`Remove ${name}`}
                  title={`Remove ${name}?`}
                  description="The steps on this path go with it."
                  onConfirm={remove}
                />
              )}
            </div>
            <ConditionEditor
              label="Taken when"
              formula={p.when}
              variables={variables}
              onChange={(when) => {
                set(paths.map((x, i) => (i === n ? { ...x, when } : x)));
              }}
            />
          </section>
        );
      })}
      {paths.length < MOST_PATHS ? (
        <Button
          variant="outline"
          className="self-start"
          onClick={() => {
            set([...paths, { when: '', label: `Path ${String(paths.length + 1)}`, steps: [] }]);
          }}
        >
          <Plus aria-hidden />
          Add a path
        </Button>
      ) : null}
    </div>
  );
}

/** "Repeat for each": the list it goes through. What it does with every item is on the canvas. */
export function RepeatForm({ st, onChange, variables }: FormProps): ReactElement {
  const lists = variables.filter((v) => v.items !== undefined);
  const over = overOf(st);
  const known = lists.some((v) => v.path === over);
  if (over !== '' && !known)
    return (
      <ValueInput
        label="The list"
        formulaOnly
        value={st['over'] as WorkflowValue}
        variables={lists}
        onChange={(v) => {
          onChange({ ...st, over: v ?? { $formula: '' } });
        }}
      />
    );
  return (
    <div className="flex flex-col gap-4">
      <FormField label="For each of" hint={lists.length === 0 ? 'Add a "Find records" step before this one first' : undefined}>
        {(p) => (
          <OptionSelect
            {...p}
            value={known ? over : undefined}
            placeholder="Choose what was found"
            options={lists.map((v) => ({ value: v.path, label: v.group.replace(/^Step: /, '') }))}
            onValueChange={(v) => {
              onChange({ ...st, over: { $formula: v } });
            }}
          />
        )}
      </FormField>
      <p className="text-sm text-ink-muted">
        The steps inside run once for every item, at most 100. They use its data under “Each item”. Add them on the canvas.
      </p>
    </div>
  );
}

interface Condition {
  readonly field: string;
  readonly op: string;
  readonly value?: WorkflowValue;
}
/** Holds when it, or any of `or`, does. */
export interface Filter extends Condition {
  readonly or?: readonly Condition[];
}

const ORDERED: ReadonlySet<FieldProps['type']> = new Set(['integer', 'decimal', 'money', 'date', 'datetime']);
const EXACT: ReadonlySet<FieldProps['type']> = new Set(['select', 'status', 'relation', 'person', 'boolean']);
const EMPTY = 'empty';
const FILLED = 'filled';

function askable(f: FieldProps): { value: string; label: string }[] {
  const there = [
    { value: FILLED, label: 'is filled in' },
    { value: EMPTY, label: 'is empty' },
  ];
  const same = [
    { value: 'eq', label: 'is' },
    { value: 'neq', label: 'is not' },
  ];
  if (f.type === 'multiSelect') return [{ value: 'contains', label: 'has' }, ...there];
  if (EXACT.has(f.type)) return [...same, ...there];
  if (ORDERED.has(f.type)) {
    const day = f.type === 'date' || f.type === 'datetime';
    return [
      ...same,
      { value: 'gt', label: day ? 'is after' : 'is more than' },
      { value: 'gte', label: day ? 'is on or after' : 'is at least' },
      { value: 'lt', label: day ? 'is before' : 'is less than' },
      { value: 'lte', label: day ? 'is on or before' : 'is at most' },
      ...there,
    ];
  }
  return [...same, { value: 'contains', label: 'contains' }, ...there];
}

const opOf = (f: Condition): string => (f.op === 'isNull' ? (f.value === false ? FILLED : EMPTY) : f.op);

/** As many as a filter takes after "or". */
const MOST_OR = 5;

/** A field, how it compares and with what. */
function ConditionRow({
  name,
  condition: f,
  fields,
  asked,
  variables,
  onChange,
  onRemove,
}: {
  name: string;
  condition: Condition;
  fields: readonly FieldInfo[];
  asked: (f: FieldProps) => { value: string; label: string }[];
  variables: readonly Variable[];
  onChange: (f: Condition) => void;
  onRemove: () => void;
}): ReactElement {
  const field = fields.find((x) => x.props.key === f.field)?.props;
  const op = opOf(f);
  return (
    <>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <OptionSelect
            aria-label={`Field of ${name}`}
            value={f.field}
            options={[
              ...(field ? [] : [{ value: f.field, label: f.field === 'id' ? 'The record itself' : f.field }]),
              ...fields.map((x) => ({ value: x.props.key, label: x.props.label })),
            ]}
            onValueChange={(key) => {
              onChange({ field: key, op: 'eq' });
            }}
          />
        </div>
        {field ? (
          <div className="min-w-0 flex-1">
            <OptionSelect
              aria-label={`Comparison of ${name}`}
              value={op}
              options={asked(field)}
              onValueChange={(next) => {
                const asksValue = next !== EMPTY && next !== FILLED;
                onChange(
                  !asksValue
                    ? { field: f.field, op: 'isNull', value: next === EMPTY }
                    : { field: f.field, op: next, ...(f.op !== 'isNull' && f.value !== undefined ? { value: f.value } : {}) },
                );
              }}
            />
          </div>
        ) : null}
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Remove ${name}`}
          onClick={() => {
            onRemove();
          }}
        >
          <X aria-hidden />
        </Button>
      </div>
      {op === EMPTY || op === FILLED ? null : (
        <ValueInput
          label="Value"
          {...(field ? { field } : {})}
          value={f.value}
          variables={variables}
          onChange={(value) => {
            const { value: _v, ...rest } = f;
            onChange(value === undefined ? rest : { ...rest, value });
          }}
        />
      )}
    </>
  );
}

/** Which records count: each filter a field, how it compares and with what. */
export function FilterRows({
  object,
  filters,
  variables,
  onChange,
  label = 'Only those where',
  none,
  without = [],
}: {
  object: string;
  filters: readonly Filter[];
  variables: readonly Variable[];
  onChange: (filters: readonly Filter[]) => void;
  label?: string;
  /** What it means when nothing is asked. */
  none: string;
  /** Comparisons that the step cannot make. */
  without?: readonly string[];
}): ReactElement {
  const { meta } = useWorkspace();
  const fields = meta.fields(object).filter((f) => f.props.type !== 'json' && !isFileField(f.props));
  const asked = (f: FieldProps): { value: string; label: string }[] => askable(f).filter((o) => !without.includes(o.value));
  const set = onChange;
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2.5">
      <span className="text-sm font-medium">{label}</span>
      {filters.length === 0 ? <p className="text-sm text-ink-muted">{none}</p> : null}
      {filters.map((f, n) => {
        const { or = [], ...own } = f;
        const all: readonly Condition[] = [own, ...or];
        const setAll = ([first, ...rest]: readonly Condition[]): void => {
          set(
            first
              ? filters.map((x, i) => (i === n ? { ...first, ...(rest.length > 0 ? { or: rest } : {}) } : x))
              : filters.filter((_, i) => i !== n),
          );
        };
        return (
          <fieldset key={`${String(n)}:${f.field}`} className="flex flex-col gap-2 rounded-lg border border-rule p-2.5">
            <legend className="sr-only">Filter {n + 1}</legend>
            {all.map((c, at) => (
              <Fragment key={`${String(at)}:${c.field}`}>
                {at > 0 ? <span className="text-sm text-ink-muted">or</span> : null}
                <ConditionRow
                  name={`filter ${String(n + 1)}${at > 0 ? `, or ${String(at)}` : ''}`}
                  condition={c}
                  fields={fields}
                  asked={asked}
                  variables={variables}
                  onChange={(next) => {
                    setAll(all.map((x, i) => (i === at ? next : x)));
                  }}
                  onRemove={() => {
                    setAll(all.filter((_, i) => i !== at));
                  }}
                />
              </Fragment>
            ))}
            {or.length < MOST_OR ? (
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                aria-label={`Or something else for filter ${String(n + 1)}`}
                disabled={fields.length === 0}
                onClick={() => {
                  const next = fields.find((x) => !all.some((y) => y.field === x.props.key)) ?? fields[0];
                  if (next) setAll([...all, { field: next.props.key, op: asked(next.props)[0]?.value ?? 'eq' }]);
                }}
              >
                <Plus aria-hidden />
                Or
              </Button>
            ) : null}
          </fieldset>
        );
      })}
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        disabled={fields.length === 0 || filters.length >= 20}
        onClick={() => {
          const f = fields.find((x) => !filters.some((y) => y.field === x.props.key)) ?? fields[0];
          if (f) set([...filters, { field: f.props.key, op: asked(f.props)[0]?.value ?? 'eq' }]);
        }}
      >
        <Plus aria-hidden />
        Add a filter
      </Button>
    </div>
  );
}

/** "Find records": which records, by what their fields hold. Later steps go through them, count them or use the first. */
export function FindForm({ st, onChange, variables, objectPicker }: FormProps & { objectPicker: ReactElement }): ReactElement {
  const { meta } = useWorkspace();
  const object = typeof st['object'] === 'string' ? st['object'] : '';
  const limit = typeof st['limit'] === 'number' ? st['limit'] : undefined;
  const many = (meta.object(object)?.props.labelPlural ?? 'records').toLowerCase();
  return (
    <div className="flex flex-col gap-4">
      {objectPicker}
      <FilterRows
        object={object}
        filters={(st['filter'] as Filter[] | undefined) ?? []}
        variables={variables}
        none={`Nothing is asked, so all ${many} are found.`}
        onChange={(filter) => {
          onChange({ ...st, filter });
        }}
      />
      <SortBy st={st} onChange={onChange} />
      <FormField
        label="How many to take"
        hint={
          limit === undefined
            ? 'Empty: all that match. If more than 100 do, the run stops and says so.'
            : `Only the first ${String(limit)} are used`
        }
      >
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            className="w-24"
            value={limit === undefined ? '' : String(limit)}
            onChange={(e) => {
              const n = Number(e.target.value);
              const { limit: _l, ...rest } = st;
              onChange(e.target.value !== '' && Number.isInteger(n) && n >= 1 ? { ...rest, limit: Math.min(n, 100) } : rest);
            }}
          />
        )}
      </FormField>
    </div>
  );
}

const UNSORTED: ReadonlySet<FieldProps['type']> = new Set(['multiSelect', 'json', 'file', 'image']);
const NOT_SORTED = '#none';

/** In what order, which decides who is first and who is taken when only some are. */
function SortBy({ st, onChange }: Pick<FormProps, 'st' | 'onChange'>): ReactElement {
  const { meta } = useWorkspace();
  const object = typeof st['object'] === 'string' ? st['object'] : '';
  const [first, ...more] = (st['sort'] as { field: string; direction: 'asc' | 'desc' }[] | undefined) ?? [];
  const set = (sort: { field: string; direction: 'asc' | 'desc' } | undefined): void => {
    const { sort: _s, ...rest } = st;
    onChange(sort ? { ...rest, sort: [sort, ...more] } : rest);
  };
  const type = meta.field(object, first?.field ?? '')?.props.type;
  const words =
    type === 'date' || type === 'datetime'
      ? ['Earliest first', 'Latest first']
      : type !== undefined && ORDERED.has(type)
        ? ['Smallest first', 'Largest first']
        : ['From A to Z', 'From Z to A'];
  return (
    <FormField label="In the order of">
      {(p) => (
        <div className="flex flex-wrap gap-2">
          <div className="min-w-40 flex-1">
            <OptionSelect
              {...p}
              value={first?.field ?? NOT_SORTED}
              options={[
                { value: NOT_SORTED, label: 'When they were made' },
                ...meta
                  .fields(object)
                  .filter((f) => !UNSORTED.has(f.props.type))
                  .map((f) => ({ value: f.props.key, label: f.props.label })),
              ]}
              onValueChange={(v) => {
                set(v === NOT_SORTED ? undefined : { field: v, direction: first?.direction ?? 'asc' });
              }}
            />
          </div>
          {first ? (
            <div className="min-w-36 flex-1">
              <OptionSelect
                aria-label="Which come first"
                value={first.direction}
                options={[
                  { value: 'asc', label: words[0] ?? '' },
                  { value: 'desc', label: words[1] ?? '' },
                ]}
                onValueChange={(v) => {
                  set({ field: first.field, direction: v === 'desc' ? 'desc' : 'asc' });
                }}
              />
            </div>
          ) : null}
        </div>
      )}
    </FormField>
  );
}
