import type { ConnectionAbilities, WorkflowStep, WorkflowTrigger, WorkflowValue } from '@ew/shared/contracts';
import { Button, Checkbox, FormField, Input, OptionSelect, Textarea, TextSkeleton } from '@ew/ui/components';
import { X } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import { isFileField } from '../../shared/format/files';
import { FindForm, PathsForm, RepeatForm } from './block-forms';
import { ConditionEditor } from './condition';
import { AddUpForm, CodeForm, ShareForm } from './more-forms';
import { AskForm, CopyTo, WhoIsAsked } from './people-forms';
import { ScheduleForm } from './schedule-form';
import { filledByPlatform, flowStates } from '../../shared/metadata/metadata';
import { durationText, FORM_STEPS, matchable, TRIGGER_LABEL, type FormStep } from './domain/workflows';
import type { Variable } from './domain/variables';
import { Attachments, type Attachment } from './attachments';
import { ConnectorActionFields, ConnectorTriggerFields } from './connector-fields';
import { FieldValues, ValueInput } from './fields';

type Step = WorkflowStep & Record<string, unknown>;

/** Somebody to notify, chosen by name or taken from the data. */
const A_PERSON = { object: 'custom.value', key: 'person', type: 'person' as const, label: 'Person' };
/** A select's "none" choice: select options cannot have an empty value. */
const ANY = '__any__';

/** A step property that holds text, or empty. */
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);

type RequestFieldTypes = Extract<WorkflowTrigger, { type: 'webhook' }>['fields'];

/** The fields of a web request, one per line. What is typed stays as typed; whole lines become fields. */
function RequestFields({ fields, onChange }: { fields: RequestFieldTypes; onChange: (fields: RequestFieldTypes) => void }): ReactElement {
  const [text, setText] = useState(() =>
    Object.entries(fields)
      .map(([k, t]) => `${k} ${t}`)
      .join('\n'),
  );
  const read = (typed: string): { fields: RequestFieldTypes; unclear: string[] } => {
    const found: RequestFieldTypes = {};
    const unclear: string[] = [];
    for (const line of typed.split('\n').map((l) => l.trim())) {
      if (line === '') continue;
      const [k, t, ...more] = line.split(/\s+/);
      if (k !== undefined && more.length === 0 && (t === 'text' || t === 'number' || t === 'money' || t === 'bool' || t === 'date'))
        found[k] = t;
      else unclear.push(line);
    }
    return { fields: found, unclear };
  };
  const { unclear } = read(text);
  return (
    <FormField
      label="Fields of the request"
      hint="One per line: name and type (text, number, money, bool or date), such as orderRef text"
      error={unclear.length > 0 ? `Not used yet: ${unclear.join(', ')}` : undefined}
    >
      {(p) => (
        <Textarea
          {...p}
          rows={4}
          className="font-mono text-xs"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onChange(read(e.target.value).fields);
          }}
        />
      )}
    </FormField>
  );
}

/** How the workflow starts. */
export function TriggerForm({
  trigger,
  variables,
  onChange,
  onChoose,
}: {
  trigger: WorkflowTrigger;
  /** What the start itself knows, for its condition. */
  variables: readonly Variable[];
  onChange: (t: WorkflowTrigger) => void;
  /** Opens the step panel to choose what starts the workflow (ADR 0040). */
  onChoose?: () => void;
}): ReactElement {
  const { meta, can } = useWorkspace();
  const abilities = useRead<ConnectionAbilities[]>('connections.actions', {}, { enabled: can('useConnections') });
  const objects = meta.objects().map((o) => ({ value: o.props.key, label: o.props.labelPlural }));
  const events = meta
    .events()
    .map((e) => ({ value: `${e.type}@${String(e.version)}`, label: e.description ?? `${e.type} (v${String(e.version)})` }));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3 rounded-lg border border-rule px-3 py-2">
        <div className="min-w-0">
          <p className="text-xs text-ink-muted">Starts</p>
          <p className="truncate text-sm font-medium">{TRIGGER_LABEL[trigger.type]}</p>
        </div>
        {onChoose ? (
          <Button variant="outline" size="sm" onClick={onChoose}>
            Change
          </Button>
        ) : null}
      </div>
      {trigger.type === 'recordEvent' ? (
        <>
          <FormField label="Object">
            {(p) => (
              <OptionSelect
                {...p}
                value={trigger.object}
                options={objects}
                onValueChange={(v) => {
                  // A stage belongs to the object chosen before.
                  const { toState: _s, fields: _f, ...rest } = trigger;
                  onChange({ ...rest, object: v });
                }}
              />
            )}
          </FormField>
          <FormField label="When a record">
            {(p) => (
              <OptionSelect
                {...p}
                value={trigger.event}
                options={[
                  { value: 'created', label: 'is created' },
                  { value: 'updated', label: 'is updated' },
                  { value: 'saved', label: 'is created or updated' },
                  { value: 'transitioned', label: 'changes stage' },
                  { value: 'deleted', label: 'is deleted' },
                  { value: 'restored', label: 'is restored' },
                ]}
                onValueChange={(v) => {
                  const { toState: _s, fields, ...rest } = trigger;
                  const watches = v === 'updated' || v === 'saved';
                  onChange({ ...rest, event: v as typeof trigger.event, ...(watches && fields ? { fields } : {}) });
                }}
              />
            )}
          </FormField>
          {trigger.event === 'updated' || trigger.event === 'saved' ? <WatchedFields trigger={trigger} onChange={onChange} /> : null}
          {trigger.event === 'transitioned' ? (
            <FormField label="Only into the stage" hint="Leave empty for any stage">
              {(p) => (
                <OptionSelect
                  {...p}
                  value={trigger.toState ?? ANY}
                  options={[
                    { value: ANY, label: 'Any stage' },
                    ...meta.flows(trigger.object).flatMap((f) => flowStates(f).map((s) => ({ value: s.key, label: s.label }))),
                  ]}
                  onValueChange={(v) => {
                    const { toState: _s, ...rest } = trigger;
                    onChange(v === ANY ? rest : { ...rest, toState: v });
                  }}
                />
              )}
            </FormField>
          ) : null}
          <ConditionInput
            value={trigger.condition}
            variables={variables}
            onChange={(condition) => {
              const { condition: _c, ...rest } = trigger;
              onChange(condition === undefined ? rest : { ...rest, condition });
            }}
          />
        </>
      ) : null}
      {trigger.type === 'manual' ? (
        <>
          <FormField label="Runs on" hint="Run by hand on one record, or on nothing">
            {(p) => (
              <OptionSelect
                {...p}
                value={trigger.object ?? ANY}
                options={[{ value: ANY, label: 'No record' }, ...objects]}
                onValueChange={(v) => {
                  onChange(v === ANY ? { type: 'manual' } : { type: 'manual', object: v });
                }}
              />
            )}
          </FormField>
          {trigger.object !== undefined ? (
            <FormField
              label="With many chosen in a list"
              hint={
                trigger.many === true
                  ? 'Add "Repeat for each item" to go through them, at most 100'
                  : 'Also run from the page of one record'
              }
            >
              {(p) => (
                <OptionSelect
                  {...p}
                  value={trigger.many === true ? 'once' : 'each'}
                  options={[
                    { value: 'each', label: 'Runs once for each of them' },
                    { value: 'once', label: 'Runs once for all of them together' },
                  ]}
                  onValueChange={(v) => {
                    const { many: _m, ...rest } = trigger;
                    onChange(v === 'once' ? { ...rest, many: true } : rest);
                  }}
                />
              )}
            </FormField>
          ) : null}
          {trigger.object === undefined ? (
            <FormField label="Offer it on every page" hint="For what gets a new system ready, such as its first price list">
              {(p) => (
                <OptionSelect
                  {...p}
                  value={trigger.whileNone ?? ANY}
                  options={[
                    { value: ANY, label: 'Never' },
                    ...objects.map((o) => ({ value: o.value, label: `While there are no ${o.label.toLowerCase()}` })),
                  ]}
                  onValueChange={(v) => {
                    onChange(v === ANY ? { type: 'manual' } : { type: 'manual', whileNone: v });
                  }}
                />
              )}
            </FormField>
          ) : null}
        </>
      ) : null}
      {trigger.type === 'schedule' ? <ScheduleForm trigger={trigger} onChange={onChange} /> : null}
      {trigger.type === 'webhook' ? (
        <>
          <FormField label="Address" hint="Lowercase letters, digits and dashes">
            {(p) => (
              <Input
                {...p}
                value={trigger.path}
                onChange={(e) => {
                  onChange({ ...trigger, path: e.target.value });
                }}
              />
            )}
          </FormField>
          <RequestFields
            fields={trigger.fields}
            onChange={(fields) => {
              onChange({ ...trigger, fields });
            }}
          />
        </>
      ) : null}
      {trigger.type === 'connector' ? (
        <ConnectorTriggerFields
          trigger={trigger}
          abilities={abilities.data ?? []}
          onChange={onChange}
          condition={(t) => (
            <ConditionInput
              value={t.condition}
              variables={variables}
              onChange={(condition) => {
                const { condition: _c, ...rest } = t;
                onChange(condition === undefined ? rest : { ...rest, condition });
              }}
            />
          )}
        />
      ) : null}
      {trigger.type === 'moduleEvent' ? (
        <>
          <FormField label="Event">
            {(p) => (
              <OptionSelect
                {...p}
                value={trigger.event}
                options={events}
                onValueChange={(v) => {
                  onChange({ ...trigger, event: v });
                }}
              />
            )}
          </FormField>
          <ConditionInput
            value={trigger.condition}
            variables={variables}
            onChange={(condition) => {
              const { condition: _c, ...rest } = trigger;
              onChange(condition === undefined ? rest : { ...rest, condition });
            }}
          />
        </>
      ) : null}
    </div>
  );
}

/** Which changes count: any, or only those in the fields that are ticked. */
function WatchedFields({
  trigger,
  onChange,
}: {
  trigger: Extract<WorkflowTrigger, { type: 'recordEvent' }>;
  onChange: (t: WorkflowTrigger) => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const watched = trigger.fields ?? [];
  const label = (key: string): string => meta.field(trigger.object, key)?.props.label ?? key;
  const set = (fields: string[]): void => {
    const { fields: _f, ...rest } = trigger;
    onChange(fields.length > 0 ? { ...rest, fields } : rest);
  };
  const others = meta.fields(trigger.object).filter((f) => !watched.includes(f.props.key));
  return (
    <div role="group" aria-label="When these fields change" className="flex flex-col gap-2">
      <span className="text-sm font-medium">When these fields change</span>
      {watched.length === 0 ? <p className="text-sm text-ink-muted">Any change counts.</p> : null}
      {watched.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {watched.map((k) => (
            <li key={k} className="flex h-8 items-center rounded-lg bg-thread-soft pl-2.5 text-sm text-thread">
              {label(k)}
              <button
                type="button"
                aria-label={`Do not watch ${label(k)}`}
                className="grid h-full w-8 place-items-center hover:text-ink"
                onClick={() => {
                  set(watched.filter((x) => x !== k));
                }}
              >
                <X aria-hidden className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <OptionSelect
        key={watched.length}
        aria-label="Watch a field"
        placeholder="Watch only some fields"
        value={undefined}
        options={others.map((f) => ({ value: f.props.key, label: f.props.label }))}
        onValueChange={(k) => {
          set([...watched, k]);
        }}
      />
    </div>
  );
}

function ConditionInput({
  value,
  variables,
  onChange,
}: {
  value: string | undefined;
  variables: readonly Variable[];
  onChange: (v: string | undefined) => void;
}): ReactElement {
  return (
    <ConditionEditor
      label="Only when"
      formula={value ?? ''}
      variables={variables}
      empty="Every time. Add a condition to start only for some."
      onChange={(formula) => {
        onChange(formula === '' ? undefined : formula);
      }}
    />
  );
}

interface Role {
  readonly key: string;
  readonly label: string;
}
interface Connection {
  readonly key: string;
  readonly kind: 'http' | 'smtp' | 'connector';
  readonly name: string;
}

/** The settings of one step. Steps without a form are edited as JSON. */
export function StepForm({
  step,
  onChange,
  variables,
}: {
  step: WorkflowStep;
  onChange: (s: WorkflowStep) => void;
  variables: readonly Variable[];
}): ReactElement {
  const st = step as Step;
  if (!(FORM_STEPS as readonly string[]).includes(step.type)) return <JsonStep step={step} onChange={onChange} />;
  return <FormStepFields type={step.type as FormStep} st={st} onChange={onChange} variables={variables} />;
}

function FormStepFields({
  type,
  st,
  onChange,
  variables,
}: {
  type: FormStep;
  st: Step;
  onChange: (s: WorkflowStep) => void;
  variables: readonly Variable[];
}): ReactElement {
  const { meta, can } = useWorkspace();
  const roles = useRead<Role[]>('roles.list', {}, { enabled: type === 'notify' });
  const abilities = useRead<ConnectionAbilities[]>(
    'connections.actions',
    {},
    { enabled: type === 'connectorAction' && can('useConnections') },
  );
  const connections = useRead<Connection[]>('connections.list', {}, { enabled: type === 'sendEmail' || type === 'httpRequest' });
  const set = (patch: Record<string, unknown>): void => {
    onChange({ ...st, ...patch });
  };
  const object = typeof st['object'] === 'string' ? st['object'] : '';
  const objectPicker = (
    <FormField label="Object">
      {(p) => (
        <OptionSelect
          {...p}
          value={object}
          options={meta.objects().map((o) => ({ value: o.props.key, label: o.props.labelPlural }))}
          onValueChange={(v) => {
            const known = variables.find((x) => x.object === v);
            set({
              object: v,
              ...('values' in st ? { values: {} } : {}),
              ...('filter' in st ? { filter: [], sort: undefined } : {}),
              ...('groupBy' in st ? { groupBy: [], sums: [] } : {}),
              ...('match' in st ? { match: matchable(meta, v)[0]?.props.key ?? '' } : {}),
              ...('event' in st ? { event: '' } : {}),
              ...('record' in st ? { record: { $formula: known?.path ?? '' } } : {}),
            });
          }}
        />
      )}
    </FormField>
  );
  const calculated = meta.calculatedFields(object);
  const editable = meta
    .fields(object)
    .filter((f) => f.props.type !== 'status' && f.props.type !== 'json' && !isFileField(f.props))
    .filter((f) => !calculated.has(f.props.key) && !filledByPlatform(f.props))
    .map((f) => f.props);
  const recordPicker = (
    <ValueInput
      label="Which record"
      formulaOnly
      value={st['record'] as WorkflowValue}
      variables={variables.filter((v) => v.object === object)}
      onChange={(v) => {
        set({ record: v ?? { $formula: '' } });
      }}
    />
  );
  switch (type) {
    case 'recordCreate':
      return (
        <div className="flex flex-col gap-4">
          {objectPicker}
          <FieldValues
            fields={editable}
            values={(st['values'] as Record<string, WorkflowValue> | undefined) ?? {}}
            variables={variables}
            onChange={(values) => {
              set({ values });
            }}
          />
        </div>
      );
    case 'recordUpdate':
      return (
        <div className="flex flex-col gap-4">
          {objectPicker}
          {recordPicker}
          <p className="text-xs text-ink-muted">Only the fields you fill in change.</p>
          <FieldValues
            fields={editable.map(({ required: _r, ...f }) => f)}
            values={(st['values'] as Record<string, WorkflowValue> | undefined) ?? {}}
            variables={variables}
            onChange={(values) => {
              set({ values });
            }}
          />
        </div>
      );
    case 'recordTransition': {
      const moves = meta
        .flows(object)
        .flatMap((f) =>
          Object.values(f.props.states).flatMap((s) =>
            Object.entries(s.on ?? {}).map(([event, t]) => ({ value: event, label: t.label ?? event })),
          ),
        );
      const unique = moves.filter((m, i) => moves.findIndex((x) => x.value === m.value) === i);
      return (
        <div className="flex flex-col gap-4">
          {objectPicker}
          {recordPicker}
          <FormField label="Move" hint={unique.length === 0 ? 'This object has no status flow' : undefined}>
            {(p) => (
              <OptionSelect
                {...p}
                value={str(st['event'])}
                options={unique}
                onValueChange={(v) => {
                  set({ event: v });
                }}
              />
            )}
          </FormField>
        </div>
      );
    }
    case 'recordDelete':
      return (
        <div className="flex flex-col gap-4">
          {objectPicker}
          {recordPicker}
        </div>
      );
    case 'recordUpsert': {
      const by = matchable(meta, object);
      const match = str(st['match']);
      const first = editable.filter((f) => f.key === match);
      return (
        <div className="flex flex-col gap-4">
          {objectPicker}
          <FormField
            label="Find it by"
            hint="With one that has this value, it is changed. With none, it is made. With more, the run stops."
          >
            {(p) => (
              <OptionSelect
                {...p}
                value={match}
                options={by.map((f) => ({ value: f.props.key, label: f.props.label }))}
                onValueChange={(v) => {
                  set({ match: v });
                }}
              />
            )}
          </FormField>
          <FieldValues
            fields={[...first, ...editable.filter((f) => f.key !== match)]}
            values={(st['values'] as Record<string, WorkflowValue> | undefined) ?? {}}
            variables={variables}
            onChange={(values) => {
              set({ values });
            }}
          />
        </div>
      );
    }
    case 'onlyIf':
      return (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-ink-muted">
            When this is not true, the steps after it are left out: the rest of the workflow, of its path, or for this item. Nothing fails.
          </p>
          <ConditionEditor
            label="Continue only if"
            formula={str(st['when'])}
            variables={variables}
            onChange={(when) => {
              set({ when });
            }}
          />
        </div>
      );
    case 'recordGroups':
      return <AddUpForm st={st} onChange={onChange} variables={variables} objectPicker={objectPicker} />;
    case 'share':
      return <ShareForm st={st} onChange={onChange} variables={variables} />;
    case 'code':
      return <CodeForm st={st} onChange={onChange} variables={variables} />;
    case 'form':
      return <AskForm st={st} onChange={onChange} variables={variables} />;
    case 'recordFind':
      return <FindForm st={st} onChange={onChange} variables={variables} objectPicker={objectPicker} />;
    case 'branch':
      return <PathsForm st={st} onChange={onChange} variables={variables} />;
    case 'iterator':
      return <RepeatForm st={st} onChange={onChange} variables={variables} />;
    case 'fail':
      return (
        <ValueInput
          label="What it says"
          placeholder="Why it stopped, for whoever looks at the run"
          value={st['message'] as WorkflowValue}
          variables={variables}
          onChange={(v) => {
            set({ message: v ?? '' });
          }}
        />
      );
    case 'approval': {
      return (
        <div className="flex flex-col gap-4">
          <FormField label="Title">
            {(p) => (
              <Input
                {...p}
                value={str(st['title'])}
                onChange={(e) => {
                  set({ title: e.target.value });
                }}
              />
            )}
          </FormField>
          <ValueInput
            label="Details"
            multiline
            value={st['description'] as WorkflowValue}
            variables={variables}
            onChange={(v) => {
              const { description: _d, ...rest } = st;
              onChange(v === undefined ? rest : { ...rest, description: v });
            }}
          />
          <WhoIsAsked
            label="Who approves"
            value={(st['assignees'] as { roles?: string[] } | undefined) ?? {}}
            variables={variables}
            onChange={(assignees) => {
              set({ assignees });
            }}
          />
          <DurationInput
            label="Expires after"
            hint="Empty: waits until someone answers"
            value={st['timeout'] as string | undefined}
            onChange={(timeout) => {
              const { timeout: _t, ...rest } = st;
              onChange(timeout === undefined ? rest : { ...rest, timeout });
            }}
          />
        </div>
      );
    }
    case 'delay': {
      const until = st['until'] !== undefined;
      return (
        <div className="flex flex-col gap-4">
          <FormField label="Wait">
            {(p) => (
              <OptionSelect
                {...p}
                value={until ? 'until' : 'for'}
                options={[
                  { value: 'for', label: 'For a while' },
                  { value: 'until', label: 'Until a date' },
                ]}
                onValueChange={(v) => {
                  onChange(
                    v === 'until'
                      ? { id: st.id, type: 'delay', until: { $formula: 'today + 1' } }
                      : { id: st.id, type: 'delay', for: 'PT1H' },
                  );
                }}
              />
            )}
          </FormField>
          {until ? (
            <ValueInput
              label="Until"
              formulaOnly
              value={st['until'] as WorkflowValue}
              variables={variables.filter((v) => v.field.type === 'date')}
              onChange={(v) => {
                set({ until: v ?? { $formula: 'today + 1' } });
              }}
            />
          ) : (
            <DurationInput
              label="For"
              value={st['for'] as string | undefined}
              onChange={(d) => {
                set({ for: d ?? 'PT1H' });
              }}
            />
          )}
        </div>
      );
    }
    case 'connectorAction':
      return <ConnectorActionFields st={st} abilities={abilities.data ?? []} onChange={onChange} variables={variables} />;
    case 'aiAgent':
      return (
        <div className="flex flex-col gap-4">
          <ValueInput
            label="What to write"
            multiline
            value={st['instructions'] as WorkflowValue}
            variables={variables}
            placeholder="Summarise this week's sales for the team in five lines"
            onChange={(v) => {
              set({ instructions: v ?? '' });
            }}
          />
          <ValueInput
            label="Data to use"
            raw
            value={st['input'] as WorkflowValue}
            variables={variables}
            placeholder="Insert the results of an earlier step"
            onChange={(v) => {
              const { input: _i, ...rest } = st;
              onChange(v === undefined ? rest : { ...rest, input: v });
            }}
          />
          <FormField label="About how many words" hint="The workspace's AI model writes it; it counts toward the month's AI use">
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                className="w-28"
                value={typeof st['maxWords'] === 'number' ? String(st['maxWords']) : ''}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  const { maxWords: _m, ...rest } = st;
                  onChange(Number.isInteger(n) && n >= 10 && n <= 2000 ? { ...rest, maxWords: n } : rest);
                }}
              />
            )}
          </FormField>
        </div>
      );
    case 'notify': {
      const to = (st['to'] as { roles?: string[]; people?: WorkflowValue[] } | undefined) ?? {};
      const chosen = to.roles ?? [];
      const setTo = (roleKeys: readonly string[], person: WorkflowValue | undefined): void => {
        set({
          to: {
            ...(roleKeys.length > 0 ? { roles: roleKeys } : {}),
            ...(person !== undefined && person !== '' ? { people: [person, ...(to.people ?? []).slice(1)] } : {}),
          },
        });
      };
      return (
        <div className="flex flex-col gap-4">
          <fieldset className="grid gap-2">
            <legend className="mb-1.5 text-sm font-medium text-ink">Everyone with the role</legend>
            {roles.isLoading ? <TextSkeleton className="w-40" /> : null}
            {(roles.data ?? []).map((r) => (
              <label key={r.key} className="flex items-center gap-2.5 text-sm text-ink">
                <Checkbox
                  checked={chosen.includes(r.key)}
                  onCheckedChange={(on) => {
                    setTo(on === true ? [...chosen, r.key] : chosen.filter((k) => k !== r.key), to.people?.[0]);
                  }}
                />
                {r.label}
              </label>
            ))}
          </fieldset>
          <ValueInput
            label="And this person"
            field={A_PERSON}
            value={to.people?.[0]}
            variables={variables}
            onChange={(v) => {
              setTo(chosen, v);
            }}
          />
          <ValueInput
            label="What it says"
            value={st['title'] as WorkflowValue}
            variables={variables}
            onChange={(v) => {
              set({ title: v ?? '' });
            }}
          />
          <ValueInput
            label="Details"
            multiline
            value={st['text'] as WorkflowValue}
            variables={variables}
            onChange={(v) => {
              const { text: _t, ...rest } = st;
              onChange(v === undefined || v === '' ? rest : { ...rest, text: v });
            }}
          />
        </div>
      );
    }
    case 'sendEmail':
    case 'httpRequest': {
      const kind = type === 'sendEmail' ? 'smtp' : 'http';
      return (
        <div className="flex flex-col gap-4">
          <FormField
            label={type === 'sendEmail' ? 'Mail server' : 'Web API'}
            hint={connections.data?.some((c) => c.kind === kind) === false ? 'Add a connection in Settings first' : undefined}
          >
            {(p) => (
              <OptionSelect
                {...p}
                value={str(st['connection'])}
                loading={connections.isLoading}
                options={(connections.data ?? []).filter((c) => c.kind === kind).map((c) => ({ value: c.key, label: c.name }))}
                onValueChange={(v) => {
                  set({ connection: v });
                }}
              />
            )}
          </FormField>
          {type === 'sendEmail' ? (
            <>
              {(['to', 'cc', 'subject'] as const).map((k) =>
                k === 'cc' ? (
                  <CopyTo key={k} st={st} onChange={onChange} variables={variables} />
                ) : (
                  <ValueInput
                    key={k}
                    label={k === 'to' ? 'To' : 'Subject'}
                    value={st[k] as WorkflowValue}
                    variables={variables}
                    onChange={(v) => {
                      set({ [k]: v ?? '' });
                    }}
                  />
                ),
              )}
              <ValueInput
                label="Message"
                multiline
                value={st['text'] as WorkflowValue}
                variables={variables}
                onChange={(v) => {
                  set({ text: v ?? '' });
                }}
              />
              <Attachments
                list={(st['attachments'] as Attachment[] | undefined) ?? []}
                variables={variables}
                onChange={(list) => {
                  const { attachments: _a, ...rest } = st;
                  onChange(list.length > 0 ? { ...rest, attachments: list } : rest);
                }}
              />
            </>
          ) : (
            <>
              <FormField label="Method">
                {(p) => (
                  <OptionSelect
                    {...p}
                    value={str(st['method'], 'POST')}
                    options={['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({ value: m, label: m }))}
                    onValueChange={(v) => {
                      set({ method: v });
                    }}
                  />
                )}
              </FormField>
              <ValueInput
                label="Path"
                value={st['path'] as WorkflowValue}
                variables={variables}
                onChange={(v) => {
                  set({ path: v ?? '/' });
                }}
              />
              {st['method'] !== 'GET' && st['method'] !== 'DELETE' ? (
                <ValueInput
                  label="Body"
                  raw
                  multiline
                  value={st['body'] as WorkflowValue}
                  variables={variables}
                  onChange={(v) => {
                    const { body: _b, ...rest } = st;
                    onChange(v === undefined ? rest : { ...rest, body: v });
                  }}
                />
              ) : null}
            </>
          )}
        </div>
      );
    }
  }
}

/** A duration as people type it: a number and a unit, stored as ISO 8601 (PT4H, P2D). */
function DurationInput({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string | undefined;
  onChange: (v: string | undefined) => void;
}): ReactElement {
  const m = value !== undefined ? /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(value) : null;
  const unit = m?.[1] !== undefined ? 'D' : m?.[3] !== undefined ? 'M' : 'H';
  const amount = m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
  const iso = (n: string, u: string): string | undefined =>
    /^\d+$/.test(n) && n !== '0' ? (u === 'D' ? `P${n}D` : `PT${n}${u}`) : undefined;
  return (
    <FormField label={label} hint={hint ?? (value !== undefined ? durationText(value) : undefined)}>
      {(p) => (
        <div className="flex gap-2">
          <Input
            {...p}
            inputMode="numeric"
            className="w-24"
            value={amount}
            onChange={(e) => {
              onChange(iso(e.target.value, unit));
            }}
          />
          <OptionSelect
            aria-label={`${label}: unit`}
            className="w-32"
            value={unit}
            options={[
              { value: 'M', label: 'minutes' },
              { value: 'H', label: 'hours' },
              { value: 'D', label: 'days' },
            ]}
            onValueChange={(u) => {
              onChange(iso(amount, u));
            }}
          />
        </div>
      )}
    </FormField>
  );
}

/** Any step, as its JSON: module steps and commands. */
export function JsonStep({ step, onChange }: { step: WorkflowStep; onChange: (s: WorkflowStep) => void }): ReactElement {
  return (
    <JsonEditor
      label="Step as JSON"
      value={step}
      onChange={(v) => {
        onChange(v as WorkflowStep);
      }}
    />
  );
}

/** The whole workflow as JSON, for what the forms do not cover. */

function JsonEditor({
  label,
  value,
  onChange,
  rows = 14,
}: {
  label: string;
  value: unknown;
  onChange: (v: unknown) => void;
  rows?: number;
}): ReactElement {
  const [text, setText] = useState(() => JSON.stringify(value, null, 2));
  const [error, setError] = useState<string>();
  return (
    <FormField label={label} error={error} hint="Checked when you publish">
      {(p) => (
        <Textarea
          {...p}
          rows={rows}
          className="font-mono text-xs"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            try {
              onChange(JSON.parse(e.target.value));
              setError(undefined);
            } catch {
              setError('Not valid JSON yet');
            }
          }}
        />
      )}
    </FormField>
  );
}
