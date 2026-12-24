import type { BlueprintAggregateFilter, BlueprintCondition, BlueprintObject, BlueprintRule } from '@ew/composer/blueprint';
import { Button, Input, OptionSelect } from '@ew/ui/components';
import { Plus, Trash2 } from 'lucide-react';
import type { ReactElement } from 'react';

/** The tests of a condition, in the words people use. */
export const TEST_LABEL: Readonly<Record<BlueprintCondition['is'], string>> = {
  filled: 'is filled in',
  empty: 'is empty',
  equal: 'is',
  notEqual: 'is not',
  greater: 'is more than',
  greaterOrEqual: 'is at least',
  less: 'is less than',
  lessOrEqual: 'is at most',
};

const EVERY_SAVE = '__save__';
const A_VALUE = '__value__';
const COUNT = '__count__';
const SUM = '__sum__';
const THIS_RECORD = '__this__';

/** What a condition is about, in words: a field, or a count or sum of other records. */
export function subjectOf(c: BlueprintCondition): string {
  if (c.count) return `the number of ${c.count.of}`;
  if (c.sum) return `the sum of ${c.sum.of} ${c.sum.field}`;
  return c.field ?? '…';
}

const replace = <T,>(list: readonly T[], i: number, item: T): T[] => list.map((x, j) => (j === i ? item : x));
const without = <T,>(list: readonly T[], i: number): T[] => list.filter((_, j) => j !== i);

/** A rule in words, for lists and the preview: "Before Collect: Paid is at least Total". */
export function ruleText(r: BlueprintRule): string {
  const conds = r.conditions
    .map((c) => {
      const right = c.is === 'filled' || c.is === 'empty' ? '' : ` ${c.otherField ?? (c.value === undefined ? '…' : String(c.value))}`;
      return `${subjectOf(c)} ${TEST_LABEL[c.is]}${right}`;
    })
    .join(' and ');
  const when = (r.when ?? [])
    .map(
      (c) =>
        `${subjectOf(c)} ${TEST_LABEL[c.is]}${c.is === 'filled' || c.is === 'empty' ? '' : ` ${c.otherField ?? String(c.value ?? '…')}`}`,
    )
    .join(' and ');
  return `${r.move !== undefined ? `Before ${r.move}` : 'On every save'}${when ? `, when ${when}` : ''}: ${conds}`;
}

const ORDER_TESTS = ['equal', 'notEqual', 'greater', 'greaterOrEqual', 'less', 'lessOrEqual'] as const;

/** The other records a count or sum looks at: which object, which field is added up, and filters. */
function AggregateEditor({
  condition,
  objects,
  ownFields,
  onChange,
}: {
  condition: BlueprintCondition;
  objects: readonly BlueprintObject[];
  ownFields: readonly string[];
  onChange: (c: BlueprintCondition) => void;
}): ReactElement {
  const a = condition.count ?? condition.sum ?? { of: '', where: [] };
  const target = objects.find((o) => o.name === a.of);
  const theirs = target?.fields.map((f) => f.name) ?? [];
  const set = (next: { of: string; where: BlueprintAggregateFilter[]; field?: string }): void => {
    const { count: _c, sum: _s, ...rest } = condition;
    onChange(
      condition.sum
        ? { ...rest, sum: { of: next.of, field: next.field ?? condition.sum.field, where: next.where } }
        : { ...rest, count: { of: next.of, where: next.where } },
    );
  };
  return (
    <div className="ml-4 flex flex-col gap-2 border-l pl-3">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
        <OptionSelect
          aria-label="Records counted"
          value={a.of}
          options={objects.map((o) => ({ value: o.name, label: o.plural }))}
          onValueChange={(v) => {
            set({ of: v, where: [] });
          }}
        />
        {condition.sum ? (
          <OptionSelect
            aria-label="Field added up"
            value={condition.sum.field}
            options={(target?.fields ?? [])
              .filter((f) => ['integer', 'decimal', 'money'].includes(f.type))
              .map((f) => ({ value: f.name, label: f.name }))}
            onValueChange={(v) => {
              set({ of: a.of, where: [...a.where], field: v });
            }}
          />
        ) : (
          <span />
        )}
      </div>
      {a.where.map((w, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
          <OptionSelect
            aria-label={`Filter field ${String(i + 1)}`}
            value={w.field}
            options={theirs.map((f) => ({ value: f, label: f }))}
            onValueChange={(v) => {
              set({ of: a.of, where: replace(a.where, i, { ...w, field: v }) });
            }}
          />
          <OptionSelect
            aria-label={`Filter test ${String(i + 1)}`}
            value={w.is}
            options={[...ORDER_TESTS.map((t) => ({ value: t, label: TEST_LABEL[t] })), { value: 'oneOf', label: 'is one of' }]}
            onValueChange={(v) => {
              const is = v as BlueprintAggregateFilter['is'];
              const { value: _v, ...rest } = w;
              set({ of: a.of, where: replace(a.where, i, (is === 'oneOf') === Array.isArray(w.value) ? { ...w, is } : { ...rest, is }) });
            }}
          />
          <OptionSelect
            aria-label={`Filter compares with ${String(i + 1)}`}
            value={w.thisRecord === true ? THIS_RECORD : (w.thisField ?? A_VALUE)}
            options={[
              { value: THIS_RECORD, label: 'this record' },
              ...ownFields.filter((f) => !f.includes('.')).map((f) => ({ value: f, label: `this record's ${f}` })),
              { value: A_VALUE, label: 'a value' },
            ]}
            onValueChange={(v) => {
              const { thisField: _f, thisRecord: _r, value: _v, ...rest } = w;
              set({
                of: a.of,
                where: replace(
                  a.where,
                  i,
                  v === THIS_RECORD ? { ...rest, thisRecord: true } : v === A_VALUE ? rest : { ...rest, thisField: v },
                ),
              });
            }}
          />
          {w.thisRecord !== true && w.thisField === undefined ? (
            <Input
              aria-label={`Filter value ${String(i + 1)}`}
              placeholder={w.is === 'oneOf' ? 'Such as Assigned, Picked up' : undefined}
              value={w.value === undefined ? '' : Array.isArray(w.value) ? w.value.join(', ') : String(w.value)}
              onChange={(e) => {
                const raw = e.target.value;
                const { value: _v, ...rest } = w;
                const one = (x: string): string | number => (/^-?\d+(\.\d+)?$/.test(x) ? Number(x) : x);
                const parts = raw
                  .split(',')
                  .map((x) => x.trim())
                  .filter((x) => x !== '');
                const next =
                  raw === ''
                    ? rest
                    : w.is === 'oneOf'
                      ? { ...rest, value: parts.length > 0 ? parts.map(one) : [raw] }
                      : { ...rest, value: one(raw) };
                set({ of: a.of, where: replace(a.where, i, next) });
              }}
            />
          ) : (
            <span />
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Remove filter ${String(i + 1)}`}
            onClick={() => {
              set({ of: a.of, where: without(a.where, i) });
            }}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      ))}
      <Button
        variant="ghost"
        size="sm"
        className="self-start"
        disabled={theirs.length === 0}
        onClick={() => {
          set({ of: a.of, where: [...a.where, { field: theirs[0] ?? '', is: 'equal', thisRecord: true }] });
        }}
      >
        <Plus aria-hidden />
        Add filter
      </Button>
    </div>
  );
}

function ConditionRow({
  condition,
  fields,
  objects,
  onChange,
  onRemove,
}: {
  condition: BlueprintCondition;
  fields: readonly string[];
  objects: readonly BlueprintObject[];
  onChange: (c: BlueprintCondition) => void;
  onRemove: () => void;
}): ReactElement {
  const compares = condition.is !== 'filled' && condition.is !== 'empty';
  const over = condition.count !== undefined || condition.sum !== undefined;
  const subject = condition.count ? COUNT : condition.sum ? SUM : (condition.field ?? '');
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
        <OptionSelect
          aria-label="Field to check"
          value={subject}
          options={[
            ...fields.map((f) => ({ value: f, label: f })),
            { value: COUNT, label: 'Number of other records…' },
            { value: SUM, label: 'Sum over other records…' },
          ]}
          onValueChange={(v) => {
            const { field: _f, count: _c, sum: _s, ...rest } = condition;
            const of = objects[0]?.name ?? '';
            if (v === COUNT) onChange({ ...rest, is: compares ? rest.is : 'equal', value: 0, count: { of, where: [] } });
            else if (v === SUM)
              onChange({
                ...rest,
                is: compares ? rest.is : 'lessOrEqual',
                sum: { of, field: objects[0]?.fields.find((f) => ['integer', 'decimal', 'money'].includes(f.type))?.name ?? '', where: [] },
              });
            else onChange({ ...rest, field: v });
          }}
        />
        <OptionSelect
          aria-label={`Test on ${subjectOf(condition)}`}
          value={condition.is}
          options={Object.entries(TEST_LABEL)
            .filter(([value]) => !over || (value !== 'filled' && value !== 'empty'))
            .map(([value, label]) => ({ value, label }))}
          onValueChange={(v) => {
            const is = v as BlueprintCondition['is'];
            const { otherField: _o, value: _v, ...rest } = condition;
            onChange(is === 'filled' || is === 'empty' ? { ...rest, is } : { ...condition, is });
          }}
        />
        {compares ? (
          <OptionSelect
            aria-label={`Compare ${subjectOf(condition)} with`}
            value={condition.otherField ?? A_VALUE}
            options={[
              { value: A_VALUE, label: 'a value' },
              ...fields.filter((f) => f !== condition.field).map((f) => ({ value: f, label: f })),
            ]}
            onValueChange={(v) => {
              const { otherField: _o, value: _v, ...rest } = condition;
              onChange(v === A_VALUE ? rest : { ...rest, otherField: v });
            }}
          />
        ) : (
          <span />
        )}
        {compares && condition.otherField === undefined ? (
          <Input
            aria-label={`Value for ${subjectOf(condition)}`}
            placeholder="Such as 0, 2027-03-01 or 85000 KES"
            value={condition.value === undefined ? '' : String(condition.value)}
            onChange={(e) => {
              const raw = e.target.value;
              const { value: _v, ...rest } = condition;
              onChange(raw === '' ? rest : { ...rest, value: /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw });
            }}
          />
        ) : (
          <span />
        )}
        <Button variant="ghost" size="icon-sm" aria-label={`Remove the condition on ${subjectOf(condition)}`} onClick={onRemove}>
          <Trash2 aria-hidden />
        </Button>
      </div>
      {over ? <AggregateEditor condition={condition} objects={objects} ownFields={fields} onChange={onChange} /> : null}
    </div>
  );
}

/** An object's rules: what must hold on every save, or before a move of its stages. */
export function RulesEditor({
  object,
  objects = [],
  onChange,
}: {
  object: BlueprintObject;
  /** The blueprint's objects, so conditions can read fields of linked records ("Customer.Credit limit"). */
  objects?: readonly BlueprintObject[];
  onChange: (o: BlueprintObject) => void;
}): ReactElement {
  const rules = object.rules ?? [];
  const targetOf = (f: BlueprintObject['fields'][number]): BlueprintObject | undefined =>
    f.type === 'relation' ? objects.find((o) => o.name === f.linksTo || o.plural === f.linksTo) : undefined;
  // Fields of linked records, and of the records those link to: rules follow two links at most.
  const readable = (prefix: string, target: BlueprintObject, depth: number): string[] => [
    ...target.fields.flatMap((x) => {
      const next = targetOf(x);
      return [`${prefix}.${x.name}`, ...(next && depth < 2 ? readable(`${prefix}.${x.name}`, next, depth + 1) : [])];
    }),
    ...(target.statusFlow ? [`${prefix}.Status`] : []),
  ];
  const linked = object.fields.flatMap((f) => {
    const target = targetOf(f);
    return target ? readable(f.name, target, 1) : [];
  });
  const fields = [...object.fields.map((f) => f.name), ...linked];
  const moves = object.statusFlow?.moves.map((m) => m.name) ?? [];
  const set = (next: BlueprintRule[]): void => {
    const { rules: _r, ...rest } = object;
    onChange(next.length === 0 ? rest : { ...rest, rules: next });
  };
  return (
    <div className="border-t px-4 py-3">
      <p className="mb-2 text-xs text-muted-foreground">
        Rules (on this record&apos;s fields, records it links to, and counts or sums of other records)
      </p>
      <div className="flex flex-col gap-3">
        {rules.map((r, i) => (
          <div key={i} role="group" aria-label={`Rule ${r.name}`} className="flex flex-col gap-2 rounded-md border bg-muted/30 p-3">
            <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,2fr)_auto] items-center gap-2">
              <Input
                aria-label="Rule name"
                value={r.name}
                onChange={(e) => {
                  set(replace(rules, i, { ...r, name: e.target.value }));
                }}
              />
              <OptionSelect
                aria-label={`When ${r.name} is checked`}
                value={r.move ?? EVERY_SAVE}
                options={[{ value: EVERY_SAVE, label: 'On every save' }, ...moves.map((m) => ({ value: m, label: `Before ${m}` }))]}
                onValueChange={(v) => {
                  const { move: _m, ...rest } = r;
                  set(replace(rules, i, v === EVERY_SAVE ? rest : { ...rest, move: v }));
                }}
              />
              <Input
                aria-label={`Message for ${r.name}`}
                placeholder="What people are told when it does not hold"
                value={r.message}
                onChange={(e) => {
                  set(replace(rules, i, { ...r, message: e.target.value }));
                }}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove rule ${r.name}`}
                onClick={() => {
                  set(without(rules, i));
                }}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
            {r.conditions.map((c, j) => (
              <ConditionRow
                key={j}
                condition={c}
                fields={fields}
                objects={objects}
                onChange={(nc) => {
                  set(replace(rules, i, { ...r, conditions: replace(r.conditions, j, nc) }));
                }}
                onRemove={() => {
                  if (r.conditions.length > 1) set(replace(rules, i, { ...r, conditions: without(r.conditions, j) }));
                }}
              />
            ))}
            {(r.when ?? []).length > 0 ? <p className="text-xs text-muted-foreground">Only when</p> : null}
            {(r.when ?? []).map((c, j) => (
              <ConditionRow
                key={`when${String(j)}`}
                condition={c}
                fields={fields}
                objects={objects}
                onChange={(nc) => {
                  set(replace(rules, i, { ...r, when: replace(r.when ?? [], j, nc) }));
                }}
                onRemove={() => {
                  const { when: _w, ...rest } = r;
                  const next = without(r.when ?? [], j);
                  set(replace(rules, i, next.length === 0 ? rest : { ...rest, when: next }));
                }}
              />
            ))}
            <div className="flex flex-wrap gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  set(replace(rules, i, { ...r, conditions: [...r.conditions, { field: fields[0] ?? '', is: 'filled' }] }));
                }}
              >
                <Plus aria-hidden />
                Add condition
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  set(replace(rules, i, { ...r, when: [...(r.when ?? []), { field: fields[0] ?? '', is: 'filled' }] }));
                }}
              >
                <Plus aria-hidden />
                Only when…
              </Button>
            </div>
          </div>
        ))}
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="mt-2"
        disabled={fields.length === 0}
        onClick={() => {
          set([...rules, { name: 'New rule', conditions: [{ field: fields[0] ?? '', is: 'filled' }], message: 'This is not allowed yet' }]);
        }}
      >
        <Plus aria-hidden />
        Add rule
      </Button>
    </div>
  );
}
