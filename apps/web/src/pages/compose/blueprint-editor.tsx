import type { Blueprint, BlueprintField, BlueprintFlow, BlueprintObject, BlueprintStep } from '@ew/composer/blueprint';
import { Button, Checkbox, Input, OptionSelect, StatusBadge, Switch } from '@ew/ui/components';
import { Plus, Trash2 } from 'lucide-react';
import type { ReactElement } from 'react';
import { RulesEditor } from './rules-editor';

/** Field types people can pick, with the words they use. */
export const FIELD_TYPE_LABEL: Readonly<Record<BlueprintField['type'], string>> = {
  text: 'Text',
  longText: 'Long text',
  integer: 'Whole number',
  decimal: 'Number',
  money: 'Money',
  boolean: 'Yes or no',
  date: 'Date',
  datetime: 'Date and time',
  select: 'One choice',
  multiSelect: 'Several choices',
  email: 'Email',
  phone: 'Phone',
  url: 'Link',
  relation: 'Link to a record',
};

export interface Match {
  readonly name: string;
  readonly suggestion: Decision;
  readonly reason: string;
  readonly candidates: readonly { object: string; label: string; score: number; sharedFields: readonly string[] }[];
}
export type Decision = { action: 'create' } | { action: 'reuse'; object: string };

const replace = <T,>(list: readonly T[], i: number, item: T): T[] => list.map((x, j) => (j === i ? item : x));
const without = <T,>(list: readonly T[], i: number): T[] => list.filter((_, j) => j !== i);

/** A step of a scenario in words. */
export function stepText(s: BlueprintStep): string {
  const vals = (v: Readonly<Record<string, unknown>> | undefined): string =>
    v && Object.keys(v).length > 0
      ? ` with ${Object.entries(v)
          .map(([k, x]) => `${k} ${Array.isArray(x) ? x.join(', ') : String(x)}`)
          .join(', ')}`
      : '';
  switch (s.do) {
    case 'create':
      return `Create ${s.object} “${s.as}”${vals(s.values)}`;
    case 'cannotCreate':
      return `Creating ${s.object}${vals(s.values)} is refused`;
    case 'update':
      return `Change “${s.record}”${vals(s.values)}`;
    case 'move':
      return `${s.move} “${s.record}”`;
    case 'cannotMove':
      return `${s.move} “${s.record}” is refused`;
    case 'check':
      return `“${s.record}” ${s.field} is ${Array.isArray(s.equals) ? s.equals.join(', ') : String(s.equals)}`;
  }
}

function FieldRow({
  field,
  onChange,
  onRemove,
  objects,
}: {
  field: BlueprintField;
  onChange: (f: BlueprintField) => void;
  onRemove: () => void;
  objects: readonly string[];
}): ReactElement {
  const withChoices = field.type === 'select' || field.type === 'multiSelect';
  return (
    <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto_minmax(0,1.4fr)_auto] items-center gap-2 border-b py-1.5 last:border-b-0">
      <Input
        aria-label="Field name"
        value={field.name}
        onChange={(e) => {
          onChange({ ...field, name: e.target.value });
        }}
      />
      <OptionSelect
        aria-label={`Type of ${field.name}`}
        value={field.type}
        options={Object.entries(FIELD_TYPE_LABEL).map(([value, label]) => ({ value, label }))}
        onValueChange={(t) => {
          onChange({ ...field, type: t as BlueprintField['type'] });
        }}
      />
      <label className="inline-flex items-center gap-1.5 text-xs">
        <Checkbox
          checked={field.required === true}
          onCheckedChange={(v) => {
            onChange({ ...field, required: v === true });
          }}
        />
        Required
      </label>
      <div>
        {withChoices ? (
          <Input
            aria-label={`Choices of ${field.name}`}
            placeholder="Choices, separated by commas"
            value={(field.options ?? []).join(', ')}
            onChange={(e) => {
              onChange({
                ...field,
                options: e.target.value
                  .split(',')
                  .map((x) => x.trim())
                  .filter(Boolean),
              });
            }}
          />
        ) : field.type === 'relation' ? (
          <OptionSelect
            aria-label={`${field.name} links to`}
            value={field.linksTo}
            placeholder="Links to"
            options={objects.map((o) => ({ value: o, label: o }))}
            onValueChange={(v) => {
              onChange({ ...field, linksTo: v });
            }}
          />
        ) : field.type === 'money' ? (
          <Input
            aria-label={`Currency of ${field.name}`}
            placeholder="Currency, such as KES (optional)"
            maxLength={3}
            className="uppercase"
            value={field.currency ?? ''}
            onChange={(e) => {
              const c = e.target.value.toUpperCase();
              const { currency: _c, ...rest } = field;
              onChange(c === '' ? rest : { ...rest, currency: c });
            }}
          />
        ) : null}
      </div>
      <Button variant="ghost" size="icon-sm" aria-label={`Remove ${field.name}`} onClick={onRemove}>
        <Trash2 aria-hidden />
      </Button>
    </div>
  );
}

function FlowEditor({ flow, onChange }: { flow: BlueprintFlow; onChange: (f: BlueprintFlow) => void }): ReactElement {
  const names = flow.states.map((s) => s.name);
  const opts = names.map((n) => ({ value: n, label: n }));
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2">
        <Input
          aria-label="Flow name"
          value={flow.name}
          onChange={(e) => {
            onChange({ ...flow, name: e.target.value });
          }}
        />
        <OptionSelect
          aria-label="Records start in"
          value={flow.start}
          options={opts}
          onValueChange={(v) => {
            onChange({ ...flow, start: v });
          }}
        />
      </div>
      <div>
        <p className="mb-1 text-xs text-muted-foreground">States</p>
        <ol className="flex flex-col gap-1">
          {flow.states.map((s, i) => (
            <li key={i} className="flex items-center gap-2">
              <span
                aria-hidden
                className={s.name === flow.start ? 'size-2.5 rounded-full bg-primary' : 'size-2.5 rounded-full border-2 border-input'}
              />
              <Input
                aria-label={`State ${String(i + 1)}`}
                value={s.name}
                onChange={(e) => {
                  const old = s.name;
                  const name = e.target.value;
                  // Moves and the start follow a renamed state.
                  onChange({
                    ...flow,
                    start: flow.start === old ? name : flow.start,
                    states: replace(flow.states, i, { ...s, name }),
                    moves: flow.moves.map((m) => ({ ...m, from: m.from === old ? name : m.from, to: m.to === old ? name : m.to })),
                  });
                }}
              />
              <label className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap">
                <Checkbox
                  checked={s.final === true}
                  onCheckedChange={(v) => {
                    onChange({ ...flow, states: replace(flow.states, i, { ...s, final: v === true }) });
                  }}
                />
                Final
              </label>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove state ${s.name}`}
                disabled={flow.states.length <= 2}
                onClick={() => {
                  onChange({
                    ...flow,
                    states: without(flow.states, i),
                    moves: flow.moves.filter((m) => m.from !== s.name && m.to !== s.name),
                  });
                }}
              >
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ol>
        <Button
          variant="ghost"
          size="sm"
          className="mt-1"
          onClick={() => {
            onChange({ ...flow, states: [...flow.states, { name: `State ${String(flow.states.length + 1)}` }] });
          }}
        >
          <Plus aria-hidden />
          Add state
        </Button>
      </div>
      <div>
        <p className="mb-1 text-xs text-muted-foreground">Moves</p>
        <ul className="flex flex-col gap-1">
          {flow.moves.map((m, i) => (
            <li key={i} className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
              <Input
                aria-label={`Move ${String(i + 1)}`}
                value={m.name}
                onChange={(e) => {
                  onChange({ ...flow, moves: replace(flow.moves, i, { ...m, name: e.target.value }) });
                }}
              />
              <OptionSelect
                aria-label={`${m.name} from`}
                value={m.from}
                options={opts}
                onValueChange={(v) => {
                  onChange({ ...flow, moves: replace(flow.moves, i, { ...m, from: v }) });
                }}
              />
              <OptionSelect
                aria-label={`${m.name} to`}
                value={m.to}
                options={opts}
                onValueChange={(v) => {
                  onChange({ ...flow, moves: replace(flow.moves, i, { ...m, to: v }) });
                }}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove move ${m.name}`}
                disabled={flow.moves.length <= 1}
                onClick={() => {
                  onChange({ ...flow, moves: without(flow.moves, i) });
                }}
              >
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
        <Button
          variant="ghost"
          size="sm"
          className="mt-1"
          onClick={() => {
            onChange({
              ...flow,
              moves: [...flow.moves, { name: 'New move', from: flow.start, to: names.find((n) => n !== flow.start) ?? flow.start }],
            });
          }}
        >
          <Plus aria-hidden />
          Add move
        </Button>
      </div>
    </div>
  );
}

function ObjectEditor({
  object,
  match,
  decision,
  onDecision,
  onChange,
  onRemove,
  objectNames,
  allObjects,
}: {
  object: BlueprintObject;
  match: Match | undefined;
  decision: Decision;
  onDecision: (d: Decision) => void;
  onChange: (o: BlueprintObject) => void;
  onRemove: () => void;
  objectNames: readonly string[];
  allObjects: readonly BlueprintObject[];
}): ReactElement {
  const decisionOptions = [
    { value: 'create', label: `Create ${object.plural || 'a new object'}` },
    ...(match?.candidates ?? []).map((c) => ({ value: c.object, label: `Add to existing ${c.label}` })),
  ];
  return (
    <section aria-label={object.name} className="rounded-lg border bg-card">
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <Input
          aria-label="Name of one"
          className="w-48 font-medium"
          value={object.name}
          onChange={(e) => {
            onChange({ ...object, name: e.target.value });
          }}
        />
        <Input
          aria-label="Name of many"
          className="w-48"
          value={object.plural}
          onChange={(e) => {
            onChange({ ...object, plural: e.target.value });
          }}
        />
        {decisionOptions.length > 1 ? (
          <div className="w-64">
            <OptionSelect
              aria-label={`What to do with ${object.name}`}
              value={decision.action === 'reuse' ? decision.object : 'create'}
              options={decisionOptions}
              onValueChange={(v) => {
                onDecision(v === 'create' ? { action: 'create' } : { action: 'reuse', object: v });
              }}
            />
          </div>
        ) : null}
        <Button variant="ghost" size="sm" className="ml-auto" onClick={onRemove}>
          <Trash2 aria-hidden />
          Remove
        </Button>
      </header>
      {match && match.candidates.length > 0 ? (
        <p className="border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">{match.reason}</p>
      ) : null}
      <div className="grid gap-6 px-4 py-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div>
          <p className="mb-1 text-xs text-muted-foreground">Fields</p>
          {object.fields.map((f, i) => (
            <FieldRow
              key={i}
              field={f}
              objects={objectNames}
              onChange={(nf) => {
                onChange({ ...object, fields: replace(object.fields, i, nf) });
              }}
              onRemove={() => {
                onChange({ ...object, fields: without(object.fields, i) });
              }}
            />
          ))}
          <Button
            variant="ghost"
            size="sm"
            className="mt-1"
            onClick={() => {
              onChange({ ...object, fields: [...object.fields, { name: 'New field', type: 'text' }] });
            }}
          >
            <Plus aria-hidden />
            Add field
          </Button>
        </div>
        <div>
          <label className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
            <Switch
              checked={object.statusFlow !== undefined}
              onCheckedChange={(on) => {
                const { statusFlow: _f, ...rest } = object;
                onChange(
                  on
                    ? {
                        ...rest,
                        statusFlow: {
                          name: `${object.name} stages`,
                          start: 'New',
                          states: [{ name: 'New' }, { name: 'Done', final: true }],
                          moves: [{ name: 'Finish', from: 'New', to: 'Done' }],
                        },
                      }
                    : rest,
                );
              }}
            />
            Moves through stages
          </label>
          {object.statusFlow ? (
            <FlowEditor
              flow={object.statusFlow}
              onChange={(f) => {
                onChange({ ...object, statusFlow: f });
              }}
            />
          ) : null}
        </div>
      </div>
      <RulesEditor object={object} objects={allObjects} onChange={onChange} />
    </section>
  );
}

/** A blueprint, editable: objects, fields, flows, rules, decisions; scenarios can be removed. */
export function BlueprintEditor({
  blueprint,
  onChange,
  matches,
  decisions,
  onDecisions,
  existingNames,
}: {
  blueprint: Blueprint;
  onChange: (b: Blueprint) => void;
  matches: readonly Match[];
  decisions: Readonly<Record<string, Decision>>;
  onDecisions: (d: Record<string, Decision>) => void;
  existingNames: readonly string[];
}): ReactElement {
  const objectNames = [...new Set([...blueprint.objects.map((o) => o.name), ...existingNames])];
  return (
    <div className="flex flex-col gap-4">
      {blueprint.objects.map((o, i) => (
        <ObjectEditor
          key={i}
          object={o}
          objectNames={objectNames}
          allObjects={blueprint.objects}
          match={matches.find((m) => m.name === o.name)}
          decision={decisions[o.name] ?? { action: 'create' }}
          onDecision={(d) => {
            onDecisions({ ...decisions, [o.name]: d });
          }}
          onChange={(no) => {
            onChange({ ...blueprint, objects: replace(blueprint.objects, i, no) });
            if (no.name !== o.name && decisions[o.name]) {
              const { [o.name]: d, ...rest } = decisions;
              onDecisions(d ? { ...rest, [no.name]: d } : rest);
            }
          }}
          onRemove={() => {
            onChange({ ...blueprint, objects: without(blueprint.objects, i) });
          }}
        />
      ))}
      <div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            onChange({
              ...blueprint,
              objects: [
                ...blueprint.objects,
                { name: 'Thing', plural: 'Things', fields: [{ name: 'Name', type: 'text', required: true }] },
              ],
            });
          }}
        >
          <Plus aria-hidden />
          Add object
        </Button>
      </div>
      <section aria-label="Scenarios" className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Scenarios</h3>
        <p className="text-xs text-muted-foreground">
          Examples of how the system must behave. They are tested before anything is built, with tests generated from the design.
        </p>
        {blueprint.scenarios.length === 0 ? (
          <p className="text-sm text-muted-foreground">No scenarios. Generated tests still run.</p>
        ) : null}
        {blueprint.scenarios.map((s, i) => (
          <details key={i} className="rounded-md border bg-card px-3 py-2">
            <summary className="flex cursor-pointer items-center justify-between gap-2 text-sm">
              <span>{s.name}</span>
              <span className="flex items-center gap-2">
                <StatusBadge>{s.steps.length} steps</StatusBadge>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove scenario ${s.name}`}
                  onClick={(e) => {
                    e.preventDefault();
                    onChange({ ...blueprint, scenarios: without(blueprint.scenarios, i) });
                  }}
                >
                  <Trash2 aria-hidden />
                </Button>
              </span>
            </summary>
            <ol className="mt-2 list-decimal pl-5 text-sm text-muted-foreground">
              {s.steps.map((st, j) => (
                <li key={j}>{stepText(st)}</li>
              ))}
            </ol>
          </details>
        ))}
      </section>
    </div>
  );
}
