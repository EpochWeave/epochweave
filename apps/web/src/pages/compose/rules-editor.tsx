import type { BlueprintCondition, BlueprintObject, BlueprintRule } from '@ew/composer/blueprint';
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

const replace = <T,>(list: readonly T[], i: number, item: T): T[] => list.map((x, j) => (j === i ? item : x));
const without = <T,>(list: readonly T[], i: number): T[] => list.filter((_, j) => j !== i);

/** A rule in words, for lists and the preview: "Before Collect: Paid is at least Total". */
export function ruleText(r: BlueprintRule): string {
  const conds = r.conditions
    .map((c) => {
      const right = c.is === 'filled' || c.is === 'empty' ? '' : ` ${c.otherField ?? (c.value === undefined ? '…' : String(c.value))}`;
      return `${c.field} ${TEST_LABEL[c.is]}${right}`;
    })
    .join(' and ');
  const when = (r.when ?? [])
    .map(
      (c) => `${c.field} ${TEST_LABEL[c.is]}${c.is === 'filled' || c.is === 'empty' ? '' : ` ${c.otherField ?? String(c.value ?? '…')}`}`,
    )
    .join(' and ');
  return `${r.move !== undefined ? `Before ${r.move}` : 'On every save'}${when ? `, when ${when}` : ''}: ${conds}`;
}

function ConditionRow({
  condition,
  fields,
  onChange,
  onRemove,
}: {
  condition: BlueprintCondition;
  fields: readonly string[];
  onChange: (c: BlueprintCondition) => void;
  onRemove: () => void;
}): ReactElement {
  const compares = condition.is !== 'filled' && condition.is !== 'empty';
  return (
    <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
      <OptionSelect
        aria-label="Field to check"
        value={condition.field}
        options={fields.map((f) => ({ value: f, label: f }))}
        onValueChange={(v) => {
          onChange({ ...condition, field: v });
        }}
      />
      <OptionSelect
        aria-label={`Test on ${condition.field}`}
        value={condition.is}
        options={Object.entries(TEST_LABEL).map(([value, label]) => ({ value, label }))}
        onValueChange={(v) => {
          const is = v as BlueprintCondition['is'];
          if (is === 'filled' || is === 'empty') onChange({ field: condition.field, is });
          else onChange({ ...condition, is });
        }}
      />
      {compares ? (
        <OptionSelect
          aria-label={`Compare ${condition.field} with`}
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
          aria-label={`Value for ${condition.field}`}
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
      <Button variant="ghost" size="icon-sm" aria-label={`Remove the condition on ${condition.field}`} onClick={onRemove}>
        <Trash2 aria-hidden />
      </Button>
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
  const linked = object.fields.flatMap((f) => {
    const target = f.type === 'relation' ? objects.find((o) => o.name === f.linksTo || o.plural === f.linksTo) : undefined;
    if (!target) return [];
    return [
      ...target.fields.filter((x) => x.type !== 'relation').map((x) => `${f.name}.${x.name}`),
      ...(target.statusFlow ? [`${f.name}.Status`] : []),
    ];
  });
  const fields = [...object.fields.map((f) => f.name), ...linked];
  const moves = object.statusFlow?.moves.map((m) => m.name) ?? [];
  const set = (next: BlueprintRule[]): void => {
    const { rules: _r, ...rest } = object;
    onChange(next.length === 0 ? rest : { ...rest, rules: next });
  };
  return (
    <div className="border-t px-4 py-3">
      <p className="mb-2 text-xs text-muted-foreground">Rules (on this record&apos;s fields, and fields of records it links to)</p>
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
