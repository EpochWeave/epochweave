import type { FieldProps, WorkflowStep, WorkflowValue } from '@ew/shared/contracts';
import { Button, Checkbox, FormField, Input, OptionSelect, Textarea } from '@ew/ui/components';
import { Plus, X } from 'lucide-react';
import type { ReactElement } from 'react';
import { keyFromLabel } from '../../shared/metadata/changes';
import type { WorkspaceMeta } from '../../shared/metadata/metadata';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import { FilterRows, type Filter } from './block-forms';
import type { AnyStep } from './domain/step-tree';
import type { Variable } from './domain/variables';
import { ValueInput } from './fields';

interface FormProps {
  readonly st: AnyStep;
  readonly onChange: (s: WorkflowStep) => void;
  readonly variables: readonly Variable[];
}

interface Load {
  readonly object: string;
  readonly field: string;
  readonly filter?: readonly Filter[];
}

const NOT_A_ROLE = 'list:';

/** Fields that say whose a record is: a person, or a link to one of the records that are shared out among. */
export function whoseFields(
  meta: WorkspaceMeta,
  among: { role?: string } | undefined,
  object: string | undefined,
): { value: string; label: string }[] {
  return meta.objects().flatMap((o) =>
    meta
      .fields(o.props.key)
      .filter((f) => (among?.role !== undefined ? f.props.type === 'person' : f.props.type === 'relation' && f.props.target === object))
      .map((f) => ({ value: `${o.props.key}/${f.props.key}`, label: `${o.props.labelPlural}, by ${f.props.label.toLowerCase()}` })),
  );
}

/** "Share out": among whom, and who is next. */
export function ShareForm({ st, onChange, variables }: FormProps): ReactElement {
  const { meta } = useWorkspace();
  const roles = useRead<{ key: string; label: string }[]>('roles.list');
  const among = st['among'] as { role?: string; list?: { $formula: string } } | undefined;
  const lists = variables.filter((v) => v.items?.[0]?.key === 'id');
  const list = lists.find((v) => v.path === among?.list?.$formula);
  const object = list?.items?.[0]?.object;
  const how = String(st['how']);
  const load = st['load'] as Load | undefined;
  const counted = whoseFields(meta, among, object);
  const { load: _l, ...bare } = st;
  const startLoad = (options: readonly { value: string }[]): Load | undefined => {
    const [of = '', field = ''] = (options[0]?.value ?? '').split('/');
    return options.length > 0 ? { object: of, field } : undefined;
  };
  return (
    <div className="flex flex-col gap-4">
      <FormField label="Among">
        {(p) => (
          <OptionSelect
            {...p}
            loading={roles.isLoading}
            value={among?.role ?? (list ? `${NOT_A_ROLE}${list.path}` : undefined)}
            options={[
              ...(roles.data ?? []).map((r) => ({ value: r.key, label: `People with the role ${r.label}` })),
              ...lists.map((v) => ({ value: `${NOT_A_ROLE}${v.path}`, label: v.group.replace(/^(Step|Trigger): /, '') })),
            ]}
            onValueChange={(v) => {
              const next = v.startsWith(NOT_A_ROLE) ? { list: { $formula: v.slice(NOT_A_ROLE.length) } } : { role: v };
              const of = lists.find((x) => `${NOT_A_ROLE}${x.path}` === v)?.items?.[0]?.object;
              const options = whoseFields(meta, 'role' in next ? next : undefined, of);
              const still = load && options.some((o) => o.value === `${load.object}/${load.field}`) ? load : startLoad(options);
              onChange(
                how === 'fewest'
                  ? still
                    ? { ...bare, among: next, load: still }
                    : { ...bare, among: next, how: 'turn' }
                  : { ...bare, among: next },
              );
            }}
          />
        )}
      </FormField>
      <FormField
        label="Who is next"
        hint={
          how === 'turn'
            ? 'It goes on from the last one, run after run'
            : counted.length === 0
              ? 'To count, some record needs a field that says whose it is'
              : undefined
        }
      >
        {(p) => (
          <OptionSelect
            {...p}
            value={how}
            options={[
              { value: 'turn', label: 'One after the other' },
              ...(counted.length > 0 || how === 'fewest' ? [{ value: 'fewest', label: 'Whoever has the fewest' }] : []),
              { value: 'random', label: 'Anyone, by chance' },
            ]}
            onValueChange={(v) => {
              const start = startLoad(counted);
              onChange(v === 'fewest' ? (start ? { ...bare, how: v, load: start } : st) : { ...bare, how: v });
            }}
          />
        )}
      </FormField>
      {how === 'fewest' && load ? (
        <>
          <FormField label="The fewest">
            {(p) => (
              <OptionSelect
                {...p}
                value={`${load.object}/${load.field}`}
                options={counted}
                onValueChange={(v) => {
                  const [of = '', field = ''] = v.split('/');
                  onChange({ ...st, load: { object: of, field } });
                }}
              />
            )}
          </FormField>
          <FilterRows
            object={load.object}
            filters={load.filter ?? []}
            variables={variables}
            label="Counting only those where"
            none="All of them count. Add a filter to leave out, say, what is finished."
            onChange={(filter) => {
              const { filter: _f, ...rest } = load;
              onChange({ ...st, load: filter.length > 0 ? { ...rest, filter } : rest });
            }}
          />
        </>
      ) : null}
      <p className="text-sm text-ink-muted">Later steps use who it is, such as to assign a record or to tell them.</p>
    </div>
  );
}

interface GroupBy {
  readonly field: string;
  readonly as: string;
}

const GROUPED: ReadonlySet<FieldProps['type']> = new Set(['text', 'select', 'status', 'relation', 'person', 'date', 'boolean', 'integer']);
const ADDED: ReadonlySet<FieldProps['type']> = new Set(['integer', 'decimal', 'money']);
const MOST_GROUPS = 3;
const MOST_SUMS = 6;

/** What records can be grouped by: their own fields, and those of what they link to. */
function groupable(meta: WorkspaceMeta, object: string): { value: string; label: string }[] {
  const own = meta.fields(object).filter((f) => GROUPED.has(f.props.type));
  return [
    ...own.map((f) => ({ value: f.props.key, label: f.props.label })),
    ...own.flatMap((l) =>
      l.props.type === 'relation' && l.props.target !== undefined
        ? meta
            .fields(l.props.target)
            .filter((f) => GROUPED.has(f.props.type) && f.props.type !== 'relation')
            .map((f) => ({ value: `${l.props.key}.${f.props.key}`, label: `${l.props.label}: ${f.props.label}` }))
        : [],
    ),
  ];
}

/** A name for a group value that nothing else in the step has: "customer.town" as customerTown. */
function nameFor(field: string, taken: ReadonlySet<string>): string {
  const base = field.replace(/\.(\w)/, (_, c: string) => c.toUpperCase());
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}${String(n)}`;
  return name;
}

/** "Add up records": totals of a kind of record, of all of them or for each customer, month or stage. */
export function AddUpForm({ st, onChange, variables, objectPicker }: FormProps & { objectPicker: ReactElement }): ReactElement {
  const { meta } = useWorkspace();
  const object = typeof st['object'] === 'string' ? st['object'] : '';
  const groups = (st['groupBy'] as GroupBy[] | undefined) ?? [];
  const sums = (st['sums'] as string[] | undefined) ?? [];
  const amounts = meta.fields(object).filter((f) => ADDED.has(f.props.type));
  const options = groupable(meta, object);
  const many = (meta.object(object)?.props.labelPlural ?? 'records').toLowerCase();
  const setGroups = (groupBy: readonly GroupBy[]): void => {
    onChange({ ...st, groupBy });
  };
  return (
    <div className="flex flex-col gap-4">
      {objectPicker}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">Add up</legend>
        <p className="text-sm text-ink-muted">How many {many} there are always comes with it.</p>
        {amounts.map((f) => (
          <label key={f.id} className="flex items-center gap-2.5 text-sm">
            <Checkbox
              checked={sums.includes(f.props.key)}
              disabled={!sums.includes(f.props.key) && sums.length >= MOST_SUMS}
              onCheckedChange={(on) => {
                onChange({ ...st, sums: on === true ? [...sums, f.props.key] : sums.filter((k) => k !== f.props.key) });
              }}
            />
            {f.props.label}
          </label>
        ))}
      </fieldset>
      <div role="group" aria-label="For each" className="flex flex-col gap-2">
        <span className="text-sm font-medium">For each</span>
        {groups.length === 0 ? <p className="text-sm text-ink-muted">One total of them all.</p> : null}
        {groups.map((g, n) => (
          <div key={g.as} className="flex items-center gap-1">
            <div className="min-w-0 flex-1">
              <OptionSelect
                aria-label={`For each, ${String(n + 1)}`}
                value={g.field}
                options={options.filter((o) => o.value === g.field || !groups.some((x) => x.field === o.value))}
                onValueChange={(field) => {
                  const taken = new Set([...groups.filter((_, i) => i !== n).map((x) => x.as), ...sums, 'count']);
                  setGroups(groups.map((x, i) => (i === n ? { field, as: nameFor(field, taken) } : x)));
                }}
              />
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Remove group ${String(n + 1)}`}
              onClick={() => {
                setGroups(groups.filter((_, i) => i !== n));
              }}
            >
              <X aria-hidden />
            </Button>
          </div>
        ))}
        {groups.length < MOST_GROUPS ? (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            disabled={options.length === 0}
            onClick={() => {
              const free = options.find((o) => !groups.some((g) => g.field === o.value));
              if (free)
                setGroups([
                  ...groups,
                  { field: free.value, as: nameFor(free.value, new Set([...groups.map((g) => g.as), ...sums, 'count'])) },
                ]);
            }}
          >
            <Plus aria-hidden />
            {groups.length === 0 ? 'Group them' : 'Group further'}
          </Button>
        ) : null}
        {groups.length > 0 ? (
          <p className="text-sm text-ink-muted">
            Go through the groups with “Repeat for each item”. With more than 100 the run stops and says so.
          </p>
        ) : null}
      </div>
      <FilterRows
        object={object}
        filters={(st['filter'] as Filter[] | undefined) ?? []}
        variables={variables}
        none={`All ${many} count.`}
        without={['contains']}
        onChange={(filter) => {
          onChange({ ...st, filter });
        }}
      />
    </div>
  );
}

const RESULT_KINDS = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'money', label: 'Amount of money' },
  { value: 'date', label: 'Date' },
  { value: 'bool', label: 'Yes or no' },
];

/** Keeps its place in the list while its name changes. */
const renamed = <T,>(o: Readonly<Record<string, T>>, from: string, to: string): Record<string, T> =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k === from ? to : k, v]));

/** "Run code": what goes in, the code, and what comes out for later steps. */
export function CodeForm({ st, onChange, variables }: FormProps): ReactElement {
  const input = (st['input'] as Record<string, WorkflowValue> | undefined) ?? {};
  const outputs = (st['outputs'] as Record<string, string> | undefined) ?? {};
  const setPart = (key: 'input' | 'outputs', value: Record<string, unknown>): void => {
    const { [key]: _old, ...rest } = st;
    onChange(Object.keys(value).length > 0 ? { ...rest, [key]: value } : rest);
  };
  const free = (base: string, taken: object): string => {
    let name = base;
    for (let n = 2; name in taken; n++) name = `${base}${String(n)}`;
    return name;
  };
  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="What goes in" className="flex flex-col gap-2.5">
        <span className="text-sm font-medium">What goes in</span>
        {Object.entries(input).map(([k, v], n) => (
          <div key={n} className="flex flex-col gap-2 rounded-lg border border-rule p-2.5">
            <div className="flex items-center gap-1">
              <NameBox
                label={`Name of value ${String(n + 1)}`}
                name={k}
                taken={input}
                onChange={(to) => {
                  setPart('input', renamed(input, k, to));
                }}
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove ${k}`}
                onClick={() => {
                  setPart('input', Object.fromEntries(Object.entries(input).filter(([x]) => x !== k)));
                }}
              >
                <X aria-hidden />
              </Button>
            </div>
            <ValueInput
              label={`input.${k}`}
              raw
              value={v}
              variables={variables}
              onChange={(next) => {
                setPart('input', { ...input, [k]: next ?? null });
              }}
            />
          </div>
        ))}
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => {
            setPart('input', { ...input, [free('value', input)]: null });
          }}
        >
          <Plus aria-hidden />
          Add a value
        </Button>
      </div>
      <FormField
        label="Code (JavaScript)"
        hint="It gets the values as input and returns an object. It cannot reach the network or files, and has a second to finish."
      >
        {(p) => (
          <Textarea
            {...p}
            rows={12}
            spellCheck={false}
            className="font-mono text-xs"
            value={typeof st['source'] === 'string' ? st['source'] : ''}
            onChange={(e) => {
              onChange({ ...st, source: e.target.value });
            }}
          />
        )}
      </FormField>
      <div role="group" aria-label="What comes out" className="flex flex-col gap-2">
        <span className="text-sm font-medium">What comes out</span>
        {Object.keys(outputs).length === 0 ? (
          <p className="text-sm text-ink-muted">Name what the code returns, so that later steps can use it.</p>
        ) : null}
        {Object.entries(outputs).map(([k, type], n) => (
          <div key={n} className="flex items-center gap-1">
            <NameBox
              label={`Name of result ${String(n + 1)}`}
              name={k}
              taken={outputs}
              onChange={(to) => {
                setPart('outputs', renamed(outputs, k, to));
              }}
            />
            <div className="w-40 shrink-0">
              <OptionSelect
                aria-label={`Kind of result ${String(n + 1)}`}
                value={type}
                options={RESULT_KINDS}
                onValueChange={(t) => {
                  setPart('outputs', { ...outputs, [k]: t });
                }}
              />
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Remove ${k}`}
              onClick={() => {
                setPart('outputs', Object.fromEntries(Object.entries(outputs).filter(([x]) => x !== k)));
              }}
            >
              <X aria-hidden />
            </Button>
          </div>
        ))}
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => {
            setPart('outputs', { ...outputs, [free('result', outputs)]: 'text' });
          }}
        >
          <Plus aria-hidden />
          Add a result
        </Button>
      </div>
    </div>
  );
}

/** A name that formulas and code can use: letters and digits, starting with a letter, and only once. */
function NameBox({
  label,
  name,
  taken,
  onChange,
}: {
  label: string;
  name: string;
  taken: object;
  onChange: (name: string) => void;
}): ReactElement {
  return (
    <Input
      key={name}
      aria-label={label}
      className="font-mono text-xs"
      defaultValue={name}
      maxLength={40}
      onBlur={(e) => {
        const next = keyFromLabel(e.target.value);
        if (next === '' || (next !== name && next in taken)) e.target.value = name;
        else if (next !== name) onChange(next);
      }}
    />
  );
}
