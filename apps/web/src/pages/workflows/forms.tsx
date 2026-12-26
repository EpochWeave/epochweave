import type { WorkflowProps, WorkflowStep, WorkflowTrigger, WorkflowValue } from '@ew/shared/contracts';
import { FormField, Input, OptionSelect, Textarea } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { useRead, useWorkspace } from '../../app/workspace';
import { flowStates } from '../../domain/metadata';
import { outputTypes, type Abilities } from '../../domain/connectors';
import { durationText, FORM_STEPS, newTrigger, TRIGGER_LABEL, type FormStep, type Variable } from '../../domain/workflows';
import { FieldValues, ValueInput } from './fields';

type Step = WorkflowStep & Record<string, unknown>;

/** A select's "none" choice: select options cannot have an empty value. */
const ANY = '__any__';

/** A step property that holds text, or empty. */
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);

/** How the workflow starts. */
export function TriggerForm({ trigger, onChange }: { trigger: WorkflowTrigger; onChange: (t: WorkflowTrigger) => void }): ReactElement {
  const { meta, can } = useWorkspace();
  const abilities = useRead<Abilities[]>('connections.actions', {}, { enabled: can('useConnections') });
  const withTriggers = (abilities.data ?? []).filter((a) => a.triggers.length > 0);
  const objects = meta.objects().map((o) => ({ value: o.props.key, label: o.props.labelPlural }));
  const events = meta
    .events()
    .map((e) => ({ value: `${e.type}@${String(e.version)}`, label: e.description ?? `${e.type} (v${String(e.version)})` }));
  return (
    <div className="flex flex-col gap-4">
      <FormField label="Starts">
        {(p) => (
          <OptionSelect
            {...p}
            value={trigger.type}
            options={Object.entries(TRIGGER_LABEL)
              .filter(([k]) => (k !== 'moduleEvent' || events.length > 0) && (k !== 'connector' || withTriggers.length > 0))
              .map(([value, label]) => ({ value, label }))}
            onValueChange={(v) => {
              onChange(newTrigger(meta, v as WorkflowTrigger['type']));
            }}
          />
        )}
      </FormField>
      {trigger.type === 'recordEvent' ? (
        <>
          <FormField label="Object">
            {(p) => (
              <OptionSelect
                {...p}
                value={trigger.object}
                options={objects}
                onValueChange={(v) => {
                  onChange({ ...trigger, object: v });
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
                  { value: 'transitioned', label: 'changes stage' },
                  { value: 'deleted', label: 'is deleted' },
                  { value: 'restored', label: 'is restored' },
                ]}
                onValueChange={(v) => {
                  onChange({ ...trigger, event: v as typeof trigger.event });
                }}
              />
            )}
          </FormField>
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
            hint="A formula over record (and before, for updates), such as AMOUNT(record.total) > 1000"
            onChange={(condition) => {
              const { condition: _c, ...rest } = trigger;
              onChange(condition === undefined ? rest : { ...rest, condition });
            }}
          />
        </>
      ) : null}
      {trigger.type === 'manual' ? (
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
      ) : null}
      {trigger.type === 'schedule' ? (
        <>
          <FormField label="Schedule" hint="Minute, hour, day, month, weekday. 0 8 * * 1-5 is 08:00 on weekdays.">
            {(p) => (
              <Input
                {...p}
                value={trigger.cron}
                className="font-mono"
                onChange={(e) => {
                  onChange({ ...trigger, cron: e.target.value });
                }}
              />
            )}
          </FormField>
          <FormField label="Time zone" hint="Empty: the workspace's time zone">
            {(p) => (
              <Input
                {...p}
                value={trigger.timeZone ?? ''}
                placeholder="Africa/Nairobi"
                onChange={(e) => {
                  const { timeZone: _z, ...rest } = trigger;
                  onChange(e.target.value === '' ? rest : { ...rest, timeZone: e.target.value });
                }}
              />
            )}
          </FormField>
        </>
      ) : null}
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
          <FormField
            label="Fields of the request"
            hint="One per line: name and type (text, number, money, bool or date), such as orderRef text"
          >
            {(p) => (
              <Textarea
                {...p}
                rows={4}
                className="font-mono text-xs"
                value={Object.entries(trigger.fields)
                  .map(([k, t]) => `${k} ${t}`)
                  .join('\n')}
                onChange={(e) => {
                  const fields: Record<string, 'text' | 'number' | 'money' | 'bool' | 'date'> = {};
                  for (const line of e.target.value.split('\n')) {
                    const [k, t] = line.trim().split(/\s+/);
                    if (k && (t === 'text' || t === 'number' || t === 'money' || t === 'bool' || t === 'date')) fields[k] = t;
                  }
                  onChange({ ...trigger, fields });
                }}
              />
            )}
          </FormField>
        </>
      ) : null}
      {trigger.type === 'connector' ? <ConnectorTriggerFields trigger={trigger} abilities={withTriggers} onChange={onChange} /> : null}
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
            hint="A formula over event, such as AMOUNT(event.total) >= 1000"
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

/** A connector trigger: which connection, which of its triggers, its settings; the payload fields come from the trigger. */
function ConnectorTriggerFields({
  trigger,
  abilities,
  onChange,
}: {
  trigger: Extract<WorkflowTrigger, { type: 'connector' }>;
  abilities: readonly Abilities[];
  onChange: (t: WorkflowTrigger) => void;
}): ReactElement {
  const conn = abilities.find((a) => a.connection === trigger.connection);
  const t = conn?.triggers.find((x) => x.key === trigger.trigger);
  return (
    <>
      <FormField label="Connection">
        {(p) => (
          <OptionSelect
            {...p}
            value={trigger.connection}
            options={abilities.map((a) => ({ value: a.connection, label: `${a.name} (${a.connector.name})` }))}
            onValueChange={(v) => {
              onChange({ type: 'connector', connection: v, trigger: '', fields: {} });
            }}
          />
        )}
      </FormField>
      {conn ? (
        <FormField
          label="When"
          hint={
            t?.kind === 'webhook'
              ? 'The service sends these to the workflow’s own address (shown after you save)'
              : t?.kind === 'poll'
                ? 'Checked every few minutes'
                : undefined
          }
        >
          {(p) => (
            <OptionSelect
              {...p}
              value={trigger.trigger}
              options={conn.triggers.map((x) => ({ value: x.key, label: x.name }))}
              onValueChange={(v) => {
                const chosen = conn.triggers.find((x) => x.key === v);
                onChange({ type: 'connector', connection: trigger.connection, trigger: v, fields: outputTypes(chosen?.output ?? []) });
              }}
            />
          )}
        </FormField>
      ) : null}
      {(t?.input ?? []).map((param) => (
        <FormField key={param.key} label={param.label} hint={param.description} required={param.required === true}>
          {(p) => (
            <Input
              {...p}
              value={String(trigger.input?.[param.key] ?? '')}
              onChange={(e) => {
                const rest = Object.fromEntries(Object.entries(trigger.input ?? {}).filter(([k]) => k !== param.key));
                onChange({ ...trigger, input: e.target.value === '' ? rest : { ...rest, [param.key]: e.target.value } });
              }}
            />
          )}
        </FormField>
      ))}
      {t ? (
        <>
          <p className="text-xs text-ink-muted">
            Later steps can use{' '}
            {Object.keys(trigger.fields).length > 0
              ? Object.keys(trigger.fields)
                  .map((k) => `payload.${k}`)
                  .join(', ')
              : 'nothing typed from this trigger yet'}
            .
          </p>
          <ConditionInput
            value={trigger.condition}
            hint="A formula over payload, such as payload.amount > 1000"
            onChange={(condition) => {
              const { condition: _c, ...rest } = trigger;
              onChange(condition === undefined ? rest : { ...rest, condition });
            }}
          />
        </>
      ) : null}
    </>
  );
}

function ConditionInput({
  value,
  hint,
  onChange,
}: {
  value: string | undefined;
  hint: string;
  onChange: (v: string | undefined) => void;
}): ReactElement {
  return (
    <FormField label="Only when" hint={hint}>
      {(p) => (
        <Input
          {...p}
          value={value ?? ''}
          className="font-mono text-xs"
          onChange={(e) => {
            onChange(e.target.value === '' ? undefined : e.target.value);
          }}
        />
      )}
    </FormField>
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
  const roles = useRead<Role[]>('roles.list', {}, { enabled: type === 'approval' });
  const abilities = useRead<Abilities[]>('connections.actions', {}, { enabled: type === 'connectorAction' && can('useConnections') });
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
            set({ object: v, ...('values' in st ? { values: {} } : {}), ...('event' in st ? { event: '' } : {}) });
          }}
        />
      )}
    </FormField>
  );
  const editable = meta
    .fields(object)
    .filter((f) => f.props.type !== 'status' && f.props.type !== 'json')
    .map((f) => ({ key: f.props.key, label: f.props.label, ...(f.props.required === true ? { required: true } : {}) }));
  const recordPicker = (
    <ValueInput
      label="Which record"
      formulaOnly
      value={st['record'] as WorkflowValue}
      variables={variables.filter((v) => v.path.endsWith('.id'))}
      onChange={(v) => {
        set({ record: v ?? { $formula: 'record.id' } });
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
    case 'approval': {
      const assignees = (st['assignees'] as { roles?: string[] } | undefined) ?? {};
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
          <FormField label="Who approves">
            {(p) => (
              <OptionSelect
                {...p}
                value={assignees.roles?.[0]}
                options={(roles.data ?? []).map((r) => ({ value: r.key, label: r.label }))}
                onValueChange={(v) => {
                  set({ assignees: { ...assignees, roles: [v] } });
                }}
              />
            )}
          </FormField>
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
              variables={variables}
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
      return (
        <ConnectorActionFields
          st={st}
          abilities={abilities.data ?? []}
          loading={abilities.isLoading}
          onChange={onChange}
          variables={variables}
        />
      );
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
                options={(connections.data ?? []).filter((c) => c.kind === kind).map((c) => ({ value: c.key, label: c.name }))}
                onValueChange={(v) => {
                  set({ connection: v });
                }}
              />
            )}
          </FormField>
          {type === 'sendEmail' ? (
            <>
              {(['to', 'subject'] as const).map((k) => (
                <ValueInput
                  key={k}
                  label={k === 'to' ? 'To' : 'Subject'}
                  value={st[k] as WorkflowValue}
                  variables={variables}
                  onChange={(v) => {
                    set({ [k]: v ?? '' });
                  }}
                />
              ))}
              <ValueInput
                label="Message"
                multiline
                value={st['text'] as WorkflowValue}
                variables={variables}
                onChange={(v) => {
                  set({ text: v ?? '' });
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

/** A connector action step: the connection, one of the actions its permissions allow, and the action's inputs. */
function ConnectorActionFields({
  st,
  abilities,
  loading,
  onChange,
  variables,
}: {
  st: Step;
  abilities: readonly Abilities[];
  loading: boolean;
  onChange: (s: WorkflowStep) => void;
  variables: readonly Variable[];
}): ReactElement {
  const conn = abilities.find((a) => a.connection === st['connection']);
  const action = conn?.actions.find((a) => a.key === st['action']);
  const input = (st['input'] as Record<string, WorkflowValue> | undefined) ?? {};
  return (
    <div className="flex flex-col gap-4">
      <FormField
        label="Connection"
        hint={!loading && abilities.length === 0 ? 'Connect a service in Settings > Connections first' : undefined}
      >
        {(p) => (
          <OptionSelect
            {...p}
            value={str(st['connection'])}
            options={abilities.map((a) => ({ value: a.connection, label: `${a.name} (${a.connector.name})` }))}
            onValueChange={(v) => {
              onChange({ id: st.id, type: 'connectorAction', connection: v, action: '', input: {} });
            }}
          />
        )}
      </FormField>
      {conn ? (
        <FormField label="Action" hint={action?.description}>
          {(p) => (
            <OptionSelect
              {...p}
              value={str(st['action'])}
              options={conn.actions.map((a) => ({ value: a.key, label: a.kind === 'read' ? `${a.name} (looks up)` : a.name }))}
              onValueChange={(v) => {
                const chosen = conn.actions.find((a) => a.key === v);
                const outputs = outputTypes(chosen?.output ?? []);
                const { outputs: _o, ...rest } = st;
                onChange({ ...rest, action: v, input: {}, ...(Object.keys(outputs).length > 0 ? { outputs } : {}) });
              }}
            />
          )}
        </FormField>
      ) : null}
      {(action?.input ?? []).map((param) => (
        <ValueInput
          key={param.key}
          label={`${param.label}${param.required === true ? '' : ' (optional)'}`}
          multiline={param.type === 'longText' || param.type === 'json'}
          placeholder={param.placeholder ?? param.description}
          value={input[param.key]}
          variables={variables}
          onChange={(v) => {
            const rest = Object.fromEntries(Object.entries(input).filter(([k]) => k !== param.key));
            onChange({ ...st, input: v === undefined ? rest : { ...rest, [param.key]: v } });
          }}
        />
      ))}
      {action?.destructive === true ? (
        <p className="text-xs text-refused">This action deletes or cannot be undone in {conn?.connector.name}.</p>
      ) : null}
      {action ? (
        <FormField label="If the service answers with an error">
          {(p) => (
            <OptionSelect
              {...p}
              value={st['failOnError'] === false ? 'continue' : 'fail'}
              options={[
                { value: 'fail', label: 'Stop the run' },
                { value: 'continue', label: 'Carry on (later steps check ok)' },
              ]}
              onValueChange={(v) => {
                const { failOnError: _f, ...rest } = st;
                onChange(v === 'continue' ? { ...rest, failOnError: false } : rest);
              }}
            />
          )}
        </FormField>
      ) : null}
    </div>
  );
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

/** Any step, as its JSON: branches, repeats, forms, code and module steps. */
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
export function JsonWorkflow({ workflow, onChange }: { workflow: WorkflowProps; onChange: (w: WorkflowProps) => void }): ReactElement {
  return (
    <JsonEditor
      label="Workflow as JSON"
      rows={24}
      value={workflow}
      onChange={(v) => {
        onChange(v as WorkflowProps);
      }}
    />
  );
}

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
